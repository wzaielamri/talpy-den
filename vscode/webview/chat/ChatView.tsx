// Talpy Chat: a chat's conversation as it goes, drawn the way Claude's
// terminal draws it (a dot before each reply and tool call, a tool call's
// outcome under it, your prompts set off), a box to reply, what it asks while
// it waits for a permission, and its review. It shows what its host sends and
// says what you clicked.
//
// A view one page can show several times (scope.ts): the chat page shows one
// (place "page": VS Code's Talpy Chat tab, src/chatPane.ts, and the app's chat
// windows; its entry is webview/chat.tsx), the dashboard's page one per tile of
// its chat area (place "tile"). Each has its own channel (what it says and is
// told), config, state, keys (they act only while it has the keyboard), find
// bar, menus and panels, and size (its root's, .chat-view, which holds its
// fixed panels); the page's dialogs and command menu are the page's. Its
// menus draw in a layer over the page, in the window (ViewMenu.tsx); in the app, what's
// in its box is its chat's other place's too (draftChanged: its window, its tile).
//
// A tile is either form of one view, its frame (area/Frame.tsx) over it: full, the whole Talpy Chat but
// its header's name, state and ⋯ (the frame has them); or its card: the dashboard's row for its
// chat (row: the area's), its summary (area/CardSummary.tsx: the last exchange, and what it does now) and its own reply box, two lines
// high, with its send and attach buttons. The same view either way, so what's in its box and its pictures stay. A
// tile's chat that's gone (its conversation missing: deleted) says so, with a Close that closes the tile (onClose).

import { type ComponentChildren, Fragment, type JSX, render } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { askHeightOf, costNote, EXPLAIN_BUTTON, EXPLAIN_TIP, explainQuestion, newerSides, SIDE_BUTTON, SIDE_TIP, SIDE_WIDE, stopAndSendTitle, sidePickOf, sideWidthOf, sidesShown, sideWarm, type AskedSide, type ShownSide, type Side, type SidePick, awayRecap, RECAP_BUTTON, RECAP_HEAD, RECAP_TIP, QUOTE_BUTTON, QUOTE_MENU, withQuote, barY, BOX_IN_USE, COMPACT_KEEP, compactCommand, compactLabel, turnWaits, typedLater, contextNumbers, HANDOFF_CAPTION, HANDOFF_PROMPT, handoffDraft, handoffNote, contextLevel, contextUsed, adoptable, awayHead, awayParts, awayTarget, awayTip, type Away, answerFor, answerKind, answersTaken, answerText, askedShows, attachedTag, bookmarkStep, BOOKMARKS_MAX, canBookmark, canReach, entryOf, keysOf, stateOf, withBookmark, withoutBookmark, type Bookmark, type BookmarkState, findCount, findIn, findStep, type FindHit, chipsAfterSend, chipsOf, chipsWanted, clipboardCode, commandHint, commandRun, completionOf, contextHint, contextText, type ContextLeft, copyText, dayBreaks, dayLabel, lastReply, cardLines, newBelow, newChatHint, newHint, newText, timeText, whereTag, droppedPaths, fileMention, type Draft, HOLD_MS, lastKeys, mayAfter, type MayHaveGone, pendingTaken, pickerOf, pickLabel, type PendingAnswer, picturesIn, PICTURE_TYPES, promptHistory, REPLY_ANSWERS, replyAnswers, replyKey, routeHint, shownAsk, stopOf, suggestFor, type Asks, type Offers, type PendingSent, type ReplyChip, type Suggestion, testsText, TEXT_SCALES, type ChatOptions, withPick, type TurnEnded, turnHint, turnText, turnTickIn, type TurnSoFar, type BackgroundShell, SHELL_LINES, shellFold, shellLine, shellsMore, shellsWaiting, type UsualReplies, withoutPicture, type Conversation, type PaneChat, type PaneHostMessage, type PaneItem, type PaneMessage, type Made, type ReviewAnswer, fromKeyOk, SIDE_FROM_COMPACTED, SIDE_FROM_GONE, SIDE_FROM_LINE, SIDE_FROM_MENU, SIDE_FROM_TIP, sideLine, type SidePart, REMOTE_CONTROL_TAG, REMOTE_CONTROL_TIP, remoteSwitchTitle, CHAT_KEYS, textScale } from "../../../core/src/shared/pane";
import { AgentChatOpen, AgentTree } from "../components/AgentTree";
import { TaskList } from "../components/TaskList";
import { AgentPanel } from "./AgentPanel";
import { AgentOptions, NewChatOptions } from "./ChatOptions";
import { cameIn, type Incoming, putIn } from "./incoming";
import { OWN_RECAP_HEAD, OWN_RECAP_TIP, recapOf, type RecapLine } from "../../../core/src/shared/continueWith";
import { agentContextHint, agentOf, CLOSED_CHAT, type CompactBy, compactByTip, type AgentConversation, type AgentRelayNote, type ChatFind, type PageAgent, type PageKept, type SendHow } from "../../../core/src/shared/pane";
import { agentAnswerHint, agentAnswerSend, agentHint, agentStopOf, agentTag, askChoiceFor, askChoices, askEnter, boxAfterAnswer, boxAfterSend, boxWith, chatAgentOf, picksAnswered, picksSaid,
         type ChatConfigOption, type OptionPicks } from "../../../core/src/shared/pane";
import { createStore } from "../util/store";
import { WorkflowLine, WorkflowTree } from "../components/WorkflowTree";
import { AskBox, askKey as askKeyOf, askLine } from "../components/AskBox";
import { BookmarkList } from "../components/BookmarkList";
import { CardSummary } from "../area/CardSummary";
import { GoneNote } from "../components/GoneNote";
import { ChatMenuButton, chatActTold, chatMenuOn, openChatMenuAt } from "../components/ChatMenu";
import type { MenuEntry } from "../components/ContextMenu";
import { onWindowMenu, openBarMenu, WindowControls, windowItems } from "../components/WindowControls";
import type { ChatAct } from "../../../core/src/shared/chatMenu";
import { useActionBar } from "../util/actionBar";
import { BAR_KEYS, BAR_TOOLS, barColor, barSlot, BarTitle, CLOSE_CHAT, CLOSE_CHAT_TIP, hiddenTools, hostTip, READABLE_COLUMN, READABLE_COLUMN_TIP } from "./ChatBar";
import { Diff, Listing } from "../components/CodeView";
import type { AgentUsage, Answers, Decision, PermissionAsk, Session } from "../../../core/src/shared/types";
import { agentsNow, agentStatusText, agentUsageTitle, clockText, costLine, formatTokens, hostLabel, hostWhere, modeTagTitle, modeText, ranFor, setClock, showControls, usageLevel, workflowLineKey, workflowsShown } from "../../../core/src/shared/model";
import { alsoOnTag, alsoOnTitle, APART_TAG, apartTitle, sharedTagTitle } from "../util/chat";
import { IconButton } from "../components/IconButton";
import { madeTold, openMade, opensAtOnce, SAVE_PICTURE_TIP, saveMade } from "../components/MadeLine";
import { SidePanel } from "../components/SidePanel";
import { AskHold } from "../components/AskHold";
import { SideGrip, sideWidthCss } from "../components/SideGrip";
import { ViewMenu } from "./ViewMenu";
import { KeptTag, SharedTag, Tag, TestsTag } from "../components/Tag";
import { TalpyIcon } from "../components/TalpyIcon";
import { beatShown, cancelBeat, withNextBeat } from "../pets/beat";
import { I, Icon, T } from "../util/icons";
import { Markdown } from "../util/markdown";
import { ribbonCss } from "../util/ribbons";
import { shell, titleBar } from "../util/shell";
import { FieldHold, ViewSeen } from "../util/unseen";
import { fillAgent, words } from "../util/words";
import { NEW_SINCE_READ_MS, NEW_SINCE_SEEN_MS, NEW_SINCE_TIP, newSinceAfterHide, newSinceAfterSend, newSinceInView, newSinceKey, newSinceLooking, newSinceOf, newSinceReading, newSinceSeen, newSinceSeenOn, newSinceText, type NewSince } from "../../../core/src/shared/pane";
import { lowCase } from "../../vendor/find.mjs";
import { bindingMatches, escTarget, KEY_GROUPS, KEYS, keyText } from "../../vendor/keys.mjs";
import { elsewhere as keyElsewhere, asideOf, ownEnter, keyWhat } from "./keys";
import { type ChatChannel, clearFindMarks, popupOpen, POPUPS, setFindMarks, useViewScope, type ViewPlace } from "./scope";
import { foldKey, ItemRow, keyed, MAC, rowActsOf, rowShown, rowView, type RowActs, type RowPage } from "./ItemRow";
import { NamedFiles, withNamed } from "./namedFiles";
import { reuseItems } from "./sameItems";

declare global {
  interface Window {
    // (side: the side questions panel's pick, whether it was open and its width beside the chat, kept; fresh: a new chat, which has none)
    // (kept: where its page was, a chat moved to another place, checked; chat: its chat's key: both util/keptPlace.ts's;
    // inView: VS Code's, it's in the side bar's view, whose ⋯ has Close Chat: a tab has its own)
    CLAUDE_CHAT: { tab: "chat" | "review"; local: boolean; scale?: number; split?: boolean; font?: string; suggest?: boolean;
                   side?: { open: boolean; pick: string; width?: number }; askHeight?: number; fresh?: boolean; column?: boolean; still?: boolean; hour12?: boolean; kept?: unknown; chat?: string; inView?: boolean;
                   agent?: PageAgent };
    // (the app's: where a file you drop is, "" for one that's no file on this computer; VS Code gives its pages none)
    TALPY_FILES?: { pathOf(file: File): string };
  }
}

// What a view starts with (core/src/ports.ts ChatPage: the chat page's window.CLAUDE_CHAT, a tile's from its tileOpen)
export type ChatConfig = Window["CLAUDE_CHAT"];

// What another coding agent's conversation says of it (chatAgentOf: its name, icon and capabilities; its own settings, the
// pickers; whether it closed). Claude's chats have none: NO_AGENT, the same object each read, so nothing draws again
type AgentSaid = Pick<Conversation, "agent" | "agentName" | "agentIcon" | "capabilities" | "configOptions" | "closed" | "compact">;
const NO_AGENT: AgentSaid = Object.freeze({});
function agentSaidOf(was: AgentSaid, a: Conversation): AgentSaid {
  if (!a.agent) return NO_AGENT;
  const now: AgentSaid = { agent: a.agent, agentName: a.agentName, agentIcon: a.agentIcon ?? null, capabilities: a.capabilities,
                           configOptions: a.configOptions ?? [], closed: !!a.closed, compact: a.compact ?? null };
  const same = was.agent === now.agent && was.agentName === now.agentName && was.agentIcon === now.agentIcon && was.closed === now.closed
    && JSON.stringify([was.capabilities, was.configOptions, was.compact]) === JSON.stringify([now.capabilities, now.configOptions, now.compact]);
  return same ? was : now;
}

// In the app (no VS Code to bind them), the keys VS Code's commands give a chat tab (keys.mjs's commands: package.json
// binds them while the tab has the focus) are the view's: [binding, the id of what its {type: "key"} message runs]
const appBindings = (): [string, string][] => shell === "app"
  ? KEYS.flatMap((k) => k.commands ?? []).flatMap(([command, binding]) => (CHAT_KEYS[command] ? [[binding, CHAT_KEYS[command]]] : []))
  : [];
// (a chat window's own close, its title bar menu's Close: the app's Ctrl+W, keys.mjs "close", as a tile's Close says it)
const CLOSE_KEY = "Ctrl+W";
// (a host's or a container's chat: the Review tab's Diff and Open All in VS Code, in a window connected to it)
const REMOTE_DIFF_TIP = "\nIn a VS Code window connected to the chat's SSH host or container, where its files are.";

// The keys a tile's card acts on (only on what it draws): its box's (send now, when the turn ends, in the
// background; clear), the list of keys, a copy of Claude's last reply (its last lines are the card's); Ctrl+F shows the
// tile in full with its find bar. Never one that sends, allows or answers what it doesn't show (a suggested reply, the
// view's prompt, a message held back)
const CARD_KEYS: ReadonlySet<string> = new Set(["sendNow", "sendLater", "sendBackground", "clear", "help", "copyLast"]);

// Chat (your messages and Claude's replies), Steps (its tool calls too) and
// Review; its screen is in its window (Open Its Window)
type Tab = "chat" | "steps" | "review";

function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

// Claude's turn so far, at the working line's end ("8m 12s · 58 steps"): its clock ticks each
// second (turnTickIn), only while Claude works (it's made only then) and the tab is in front,
// on the working Talpy's next beat (withNextBeat: no frame of its own)
function TurnMeta({ turn, shown }: { turn: TurnSoFar; shown: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!shown) return;
    let timer = 0;
    let wish = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      const t = Date.now();
      setNow(t);
      timer = window.setTimeout(() => (wish = withNextBeat(tick)), turnTickIn(turn, t) + 20);
    };
    tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      cancelBeat(wish);
    };
  }, [turn.startedAt, shown]);
  const text = turnText(turn, now), steps = (text.indexOf(" · ") + 1 || text.length + 1) - 1; // (its steps apart: a narrow chat leaves them out)
  return <span class="pane-working-meta" title={turnHint(turn, now)}>{text.slice(0, steps)}<span class="pane-working-steps">{text.slice(steps)}</span></span>;
}

// The longest a dictation records (dictate.py LONGEST_S: its recorder stops then)
const DICTATE_MAX_S = 300;

// Talpy Chat's right-click menu (Plasma's EditMenu.qml: the same items, words and keys): on the
// conversation, Copy (what's selected), Copy Message (as its Copy button) and Select All (every
// message); on a picture a chat made or read, its Open and Save As… first (MadeLine's, and why not:
// cant); on the reply box, Undo, Redo, Cut, Copy, Paste (VS Code's own, as Ctrl+V: a picture
// too) and Select All. Elsewhere in the tab, VS Code's own menu (Cut, Copy, Paste)
type EditAt = { where: "list" | "box"; x: number; y: number; it: PaneItem | null; chosen: string; picture?: { made: Made; cant: string } | null };
type EditDo = "copy" | "quote" | "explain" | "askFrom" | "copyMessage" | "bookmark" | "selectAll" | "undo" | "redo" | "cut" | "paste"
  | "openPicture" | "savePicture";
const EDIT_KEYS: Record<string, string> = { copy: "Ctrl+C", bookmark: "Ctrl+D", selectAll: "Ctrl+A", undo: "Ctrl+Z", redo: MAC ? "Ctrl+Shift+Z" : "Ctrl+Y", cut: "Ctrl+X", paste: "Ctrl+V" };
// (explain: the chat can have side questions, Explain This after Quote in Reply, then Ask from Here on a
// message of yours or Claude's reply)
// (marks: the chat has bookmarks, Claude Code's chats: another agent's has none)
function editGroups(at: EditAt, p: { marked: boolean; explain: boolean; marks: boolean; onDo: (what: EditDo) => void }): MenuEntry[][] {
  const mark = p.marks && at.where === "list" && !!at.it && canBookmark(at.it);   // (yours, or Claude's reply, once it's in the chat)
  const from = p.explain && mark && fromKeyOk(at.it!.key);
  const item = (what: EditDo, label: string, enabled = true, title?: string): MenuEntry => {
    const key = EDIT_KEYS[what];
    return { id: what, label, disabled: !enabled, title, ...(key ? { key: MAC ? key.replace(/Ctrl\+/g, "Cmd+") : key } : {}), run: () => p.onDo(what) };
  };
  if (at.where === "box")
    return [[item("undo", "Undo"), item("redo", "Redo")],
            [item("cut", "Cut", at.chosen !== ""), item("copy", "Copy", at.chosen !== ""), item("paste", "Paste")],
            [item("selectAll", "Select All")]];
  const some = at.chosen.trim() !== "";
  return [
    ...(at.picture ? [[
      item("openPicture", at.picture.made.video ? "Open Video" : "Open Picture", !at.picture.cant, at.picture.cant || undefined),
      item("savePicture", at.picture.made.video ? "Save Video As…" : "Save Picture As…", !at.picture.cant, at.picture.cant || SAVE_PICTURE_TIP),
    ]] : []),
    [
      item("copy", "Copy", at.chosen !== ""),
      item("quote", QUOTE_MENU, some),
      ...(p.explain ? [item("explain", EXPLAIN_BUTTON, some)] : []),
      ...(from ? [item("askFrom", SIDE_FROM_MENU, true, SIDE_FROM_TIP)] : []),
      ...(at.it ? [item("copyMessage", at.it.kind === "claude" ? "Copy Message (Markdown)" : "Copy Message")] : []),
      ...(mark ? [item("bookmark", p.marked ? "Remove Bookmark" : "Bookmark Message")] : []),
      item("selectAll", "Select All"),
    ],
  ];
}

// On the message under the pointer (yours, or Claude's reply): its time, and Copy (copyText: a
// reply as Markdown, yours as you typed it), in the room above its top right corner (each such message
// has that room: styles.css --pane-tools-room), never over its text, so all of it can be selected; nothing moves.
// One for the list, moved to the message hovered: a long chat has nothing more for each message
// (its time is worked out only here), and Copied says it for a moment, as a code block's Copy. Between
// them its bookmark (filled once it's bookmarked: marked), so Copy stays where it was; hovered: the
// key it's on, for Ctrl+D while the pointer is on the bar. The pointer in the room between messages keeps
// it (on its way up to it); while you drag a selection it's out of the way, till the button is up
// (marks: the chat has bookmarks, Claude Code's chats: another agent's has none)
function HoverBar({ list, itemOf, copied, onCopy, marked, onMark, hovered, marks = true }: { list: { current: HTMLDivElement | null }; itemOf: (key: string) => PaneItem | undefined;
                    copied: string; onCopy: (it: PaneItem) => void; marked: (key: string) => boolean; onMark: (it: PaneItem) => void;
                    hovered: { current: string }; marks?: boolean }) {
  const [on, setOn] = useState("");   // (the key of the message it's on)
  const [selecting, setSelecting] = useState(false);
  hovered.current = on;
  const box = useRef<HTMLDivElement>(null);
  const rowOf = useRef<HTMLElement | null>(null);   // (the message's row, as the pointer found it)
  // Its box on its message's top right corner, as the list is laid out now: placed again each time the view is drawn
  // (before the view follows the list's end), so it goes with its message as the rows above change, the oldest leaving
  // the read at the top as a turn's steps come in. A box left where the message was is past the list's end once enough
  // went: the list counts it, and following the end scrolled there, to nothing. Its row gone: no bar
  const place = () => {
    const el = list.current, at = box.current;
    if (!el || !at || !on) return;
    let row = rowOf.current;
    if (!row || row.parentElement !== el || row.dataset.key !== on)
      row = rowOf.current = el.querySelector<HTMLElement>(`:scope > [data-key="${CSS.escape(on)}"]`);
    if (!row) {
      at.style.top = "0";   // (gone with the next drawing, before it's painted)
      setOn("");
      return;
    }
    // (its bottom on the message's top: .pane-hoverbar is drawn above that)
    at.style.top = `${row.offsetTop}px`;
    at.style.right = `${el.clientWidth - row.offsetLeft - row.offsetWidth}px`;
  };
  useLayoutEffect(place);
  const now = useRef({ on, place });   // (the pointer's handlers': this drawing's)
  now.current = { on, place };
  useEffect(() => {
    const el = list.current;
    if (!el) return undefined;
    const over = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t || t === el || t.closest(".pane-hoverbar")) return;
      const row = t.closest<HTMLElement>(".pane-you[data-key], .pane-claude[data-key]:not(.pane-asked)");
      rowOf.current = row && row.parentElement === el ? row : null;
      const key = rowOf.current?.dataset.key ?? "";
      if (key && key === now.current.on) now.current.place();   // (the same message: where it is now)
      else setOn(key);
    };
    const out = () => setOn("");
    // (a selection dragged from the list: hidden once there is one, till the button is up; listened to only meanwhile)
    let release: (() => void) | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || (e.target as Element | null)?.closest?.(".pane-hoverbar")) return;
      release?.();
      const changed = () => {
        const sel = document.getSelection();
        if (sel && !sel.isCollapsed) setSelecting(true);
      };
      const up = () => {
        release = null;
        document.removeEventListener("selectionchange", changed);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        setSelecting(false);
      };
      release = up;
      document.addEventListener("selectionchange", changed);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    };
    el.addEventListener("mouseover", over);
    el.addEventListener("mouseleave", out);
    el.addEventListener("pointerdown", down);
    return () => {
      release?.();
      el.removeEventListener("mouseover", over);
      el.removeEventListener("mouseleave", out);
      el.removeEventListener("pointerdown", down);
    };
  }, []);
  const it = on ? itemOf(on) : undefined;
  if (!on || !it || selecting) return null;
  const done = copied === on;
  const isMarked = marked(it.key);
  return (
    // (its place a box of no height on the message's top (place), the bar on it: placed by layout, its text on whole pixels)
    <div class="pane-hoverbar-at" ref={box}>
    <div class="pane-hoverbar">
      {it.at ? <span class="pane-when">{timeText(it.at, Date.now())}</span> : null}
      {marks && canBookmark(it) ? (
        <button type="button" class="icon-btn pane-mark-btn" aria-label={isMarked ? "Remove the Bookmark" : "Bookmark"}
          title={keyed(isMarked ? "Remove the Bookmark" : it.kind === "claude" ? "Bookmark This Reply" : "Bookmark Your Message", "bookmark")}
          onClick={() => onMark(it)}>
          <Icon name={isMarked ? I.bookmarked : I.bookmark} />
        </button>
      ) : null}
      <button type="button" class={done ? "md-copy copied" : "md-copy"}
        title={it.thinking ? "Copy This Thinking Line" : it.kind === "claude" ? "Copy This Reply, as Markdown" : "Copy Your Message, as You Wrote It"}
        onClick={() => onCopy(it)}>
        {/* (both words in one place: as wide with Copied as with Copy) */}
        <span class="pane-swap"><span class={done ? "off" : ""}>Copy</span><span class={done ? "" : "off"} aria-hidden={!done}>Copied</span></span>
      </button>
    </div>
    </div>
  );
}

// The keys of Talpy Chat (? in an empty box, or Talpy Chat: Keys): keys.mjs's table, the shell's keys (VS Code's
// defaults, a Mac's with Cmd; the app's); drawn only while it's open. Esc or a click outside closes it. In a tile of the
// app's chat area, the keys that act on the window there act on the tile (TILE_WHAT: keys.mjs's words are Plasma's too)
const TILE_WHAT: Record<string, string> = {
  chats: "The next tile of the chat area, in order (with Shift: the one before)",
  close: "Close the tile",
};
// Another agent's chat (agent: its name and what it can do): none of Claude Code's own keys (the grey rest of a usual
// reply, a background send, bookmarks, its window), a picture's paste only where
// it takes pictures, Claude's name its; and the keys of its own choices when it asks
const AGENT_NO_KEYS: ReadonlySet<string> = new Set(["complete", "sendBackground", "bookmark", "bookmarks", "bookmarkSteps", "openWindow"]);
const AGENT_KEY_WHAT: Record<string, string> = {
  send: "Send (Shift+Enter: a new line)",
  sendNow: "Stop and Send, in an empty box: stops the turn and sends the message waiting now",
  history: "Your earlier messages",
  allow: "Its first Allow Once choice, if it offers one (questions: Send Answers)",
  always: "Its first Always Allow choice, if it offers one",
  deny: "Its first Deny choice, with a note, if it offers one (questions: Decline…)",
};
const AGENT_ASK_KEYS: [string, string][] = [
  ["Enter", "Its first Allow Once choice, if it offers one (outside the reply box)"],
  ["Esc", "Its first Deny choice, if it offers one (outside the reply box)"],
];
// (no words of yours gone to an agent yet: its panel's box, agentRelay)
const NONE_SENT = { n: 0, text: "" };

// A command's name, of what was typed: "/compact" of "/compact keep the notes"
const commandName = (typed: string) => typed.trim().split(/\s/)[0];

// What lies over the whole view (the list of keys, a picture shown big) has the keyboard while it's open, on its Close:
// Enter and Esc close it, and no key acts on what's under it; closed, the keyboard is back where it was
function useOver(): { current: HTMLButtonElement | null } {
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const was = document.activeElement;
    close.current?.focus({ preventScroll: true });
    return () => {
      if (was instanceof HTMLElement && was !== document.body && was.isConnected) was.focus({ preventScroll: true });
    };
  }, []);
  return close;
}

function KeysHelp({ onClose, place, agent = null }: { onClose: () => void; place: ViewPlace; agent?: { who: string; pictures: boolean } | null }) {
  const shows = (id: string) => !agent || !(AGENT_NO_KEYS.has(id) || (id === "paste" && !agent.pictures));
  const close = useOver();
  const whatOf = (id: string, what: string) => (agent ? AGENT_KEY_WHAT[id] ?? what.replace(/\bClaude\b/g, agent.who) : what);
  return (
    <div class="pane-keys-at" onClick={onClose}>
      <div class="pane-keys" role="dialog" aria-label="Talpy Chat's keys" onClick={(e) => e.stopPropagation()}>
        <div class="pane-keys-head">
          <strong>Keys</strong>
          <button type="button" class="icon-btn" ref={close} title="Close (Esc)" aria-label="Close" onClick={onClose}><Icon name={I.close} /></button>
        </div>
        <dl>
          {KEY_GROUPS.map((g) => (
            <Fragment key={g}>
              <div class="pane-keys-group">{g}</div>
              {KEYS.filter((k) => k.group === g && keyText(k.id, shell) && shows(k.id)).map((k) => (
                <Fragment key={k.id}>
                  <dt><kbd>{keyText(k.id, shell, MAC)}</kbd></dt>
                  <dd>{(place === "tile" && TILE_WHAT[k.id]) || whatOf(k.id, keyWhat(k.what))}</dd>
                </Fragment>
              ))}
              {agent && g === "Answering" ? AGENT_ASK_KEYS.map(([key, what]) => (
                <Fragment key={key}>
                  <dt><kbd>{key}</kbd></dt>
                  <dd>{what}</dd>
                </Fragment>
              )) : null}
            </Fragment>
          ))}
        </dl>
        {words(shell).keysNote ? <div class="muted small">{words(shell).keysNote}</div> : null}
      </div>
    </div>
  );
}

// A picture of yours, big, over the view (its thumbnail clicked): a click, its Close or Esc closes it
function BigPicture({ src, onOpen, onClose }: { src: string; onOpen: () => void; onClose: () => void }) {
  const close = useOver();
  return (
    <div class="pane-big" role="dialog" aria-label="A picture of yours" onClick={onClose}>
      <img src={src} alt="" />
      <div class="pane-big-tools" onClick={(e) => e.stopPropagation()}>
        <button type="button" class="btn secondary small" title={words(shell).openPicture} onClick={onOpen}>
          <Icon name={I.openRun} />Open
        </button>
        <button type="button" class="btn secondary small" ref={close} title="Close (Esc)" aria-label="Close" onClick={onClose}>
          <Icon name={I.close} />
        </button>
      </div>
    </div>
  );
}

// What a chat runs in the background now, under its working line (shared/pane.ts BackgroundShell):
// on the Chat tab a line for each (the first SHELL_LINES), its command's first line cut to fit, and
// since when; on the Steps tab what Claude called it and its whole command, a long one folded (Show
// more · N more lines, as a long reply's). Plasma ShellLines.qml: the same
function ShellLines({ shells, steps }: { shells: BackgroundShell[]; steps: boolean }) {
  const [whole, setWhole] = useState<Record<string, boolean>>({});
  return (
    <div class="pane-shells">
      {(steps ? shells : shells.slice(0, SHELL_LINES)).map((s) => {
        const fold = steps ? shellFold(s.command) : null;
        const open = !fold || !!whole[s.id];
        return (
          <div class="pane-shell" key={s.id}>
            <div class="pane-shell-head">
              <span class="pane-gutter"><Icon name={I.terminal} /></span>
              <span class={steps ? "grow" : "grow pane-shell-command"} title={steps ? undefined : s.command}>
                {steps ? s.description || "Background shell" : shellLine(s)}
              </span>
              {s.started > 0 ? <span class="pane-shell-since">{steps ? "background shell, " : ""}since {timeText(s.started, Date.now())}</span> : null}
            </div>
            {steps && s.command ? <pre class="pane-shell-full">{open ? s.command.replace(/\s+$/, "") : fold?.shown}</pre> : null}
            {fold ? (
              <button type="button" class="pane-fold-more pane-shell-fold" aria-expanded={open} onClick={() => setWhole({ ...whole, [s.id]: !open })}>
                <Icon name={open ? I.peekOpen : I.peekClosed} class={open ? "up" : "down"} />
                {open ? "Show Less" : `Show More · ${fold.more === 1 ? "1 more line" : `${fold.more} more lines`}`}
              </button>
            ) : null}
          </div>
        );
      })}
      {!steps && shells.length > SHELL_LINES ? <div class="pane-shell-more">{shellsMore(shells.length - SHELL_LINES)}</div> : null}
    </div>
  );
}

// Search in the chat (Ctrl+F): a bar over the list's top right, so nothing moves, drawn only while
// it's open. What you type is looked for a slice at a time (find.mjs findIn); the list stays where
// you read till you go to a match: Enter or F3 the next one, Shift+Enter or Shift+F3 the one before
function FindBar({ query, count, input, onQuery, onStep, onClose }: {
  query: string; count: string; input: { current: HTMLInputElement | null }; onQuery: (q: string) => void; onStep: (back: boolean) => void; onClose: () => void;
}) {
  return (
    <div class="pane-find-at">
      <div class="pane-find" role="search">
        <Icon name={I.search} />
        <input ref={input} class="pane-find-text" type="text" placeholder="Find in the chat" aria-label="Find in the chat" value={query} spellcheck={false}
          onInput={(e) => onQuery((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey) {
              e.preventDefault();
              onStep(e.shiftKey);
            }
          }} />
        <span class="pane-find-count" aria-live="polite">{count}</span>
        <IconButton icon={I.findPrevious} class="pane-find-up" label="Previous Match" title="Previous Match (Shift+Enter, Shift+F3)" onClick={() => onStep(true)} />
        <IconButton icon={I.findNext} class="pane-find-down" label="Next Match" title="Next Match (Enter, F3)" onClick={() => onStep(false)} />
        <IconButton icon={I.close} label="Close" title="Close (Esc)" onClick={onClose} />
      </div>
    </div>
  );
}

// The matches in the rows near what you read, marked without touching the page (the CSS Custom
// Highlight API: nothing moves, nothing is made again), the one gone to in its own colour; every view's
// in one highlight of the page's (scope.ts setFindMarks). A row's text as it shows, without what isn't
// its words (a code block's language and Copy, a fold's button, line numbers, the gutter's marks, "Sending…")
const FIND_SKIP = ".pane-gutter, .md-code-head, .pane-fold-more, .cv-no, .cv-prompt, .pane-you-state, .pane-you-queue, .pane-you-pics, .pane-asked-toggle, .pane-asked-mark";
// A chat Find a Chat found: how many times it reads further back for a prompt of yours it hasn't read yet (each twice
// as far, chatRead.ts: to its most, 2000 items), and how long a read back to a reply of Claude's may take (a host's: 60 s)
const FIND_MORES = 5;
const FIND_REACH_MS = 65000;
// Another agent's setting it took: shown as picked till it says its value, at most this long after its answer
const PICK_SETTLE_MS = 1500;
const HELD_KEY_MS = 120; // (a key held down repeats every 25 to 50 ms, the first time after up to 2 s: heldKey says it then)
// What has Esc for itself while it's open: a menu of the settings line, a video that fills the chat
const OWN_ESC = ".pane-options .nc-menu, .pane-made-player.big";
function rowsOf(list: HTMLElement, key: string): HTMLElement[] {
  const k = CSS.escape(key);
  return [...list.querySelectorAll<HTMLElement>(`:scope > [data-key="${k}"], :scope > [data-of="${k}"]`)];
}
// Each key's first row in the list (one pass over its rows: a bookmark's, to go to it)
// "Context 31% used" in the header: how far the chat's context has come toward where Claude compacts it
// on its own, with a small bar, in the rows' colours (shared/pane.ts contextLevel); Plasma's
// ContextPill.qml the same
// (agent: another agent's chat, whose menu is its own Compact Now; with no command for that, its numbers alone, nothing
// to click; its tooltip has what the agent, who, says the chat cost so far)
function ContextPill({ ctx, open, onOpen, agent, who }: { ctx: ContextLeft; open: boolean; onOpen: (tag: HTMLElement) => void; agent?: { compact?: CompactBy | null }; who: string }) {
  const used = contextUsed(ctx);
  const agentSays = `${contextText(ctx)}\n${agentContextHint(ctx)}${ctx.cost ? `\n${costLine(ctx.cost, who)}` : ""}`;
  if (agent && !agent.compact)
    return (
      <span class={`pane-ctx pane-ctx-plain lvl-${contextLevel(ctx)}`} title={agentSays}>
        <span class="meter" aria-hidden="true"><span style={{ width: `${used}%` }} /></span>
        <PillWords text={contextText(ctx)} />
      </span>
    );
  return (
    <button type="button" class={`pane-ctx lvl-${contextLevel(ctx)}`} aria-expanded={open} aria-haspopup="menu"
      title={open ? undefined : agent ? `${agentSays}\n\nClick: Compact Now`
        : `${contextText(ctx)}\n${contextHint(ctx)}\n\nClick: Compact Now, or Continue in a New Chat`}
      onClick={(e) => onOpen(e.currentTarget)}>
      <span class="meter" aria-hidden="true"><span style={{ width: `${used}%` }} /></span>
      <PillWords text={contextText(ctx)} />
    </button>
  );
}

// "Context 31% used": in a narrow header its number alone (styles.css .pane-ctx-word), all of it in its tooltip
function PillWords({ text }: { text: string }) {
  const [, before, number, after] = /^(.*?)(\d+%)(.*)$/.exec(text) ?? ["", text, "", ""];
  return <span><span class="pane-ctx-word">{before}</span>{number}<span class="pane-ctx-word">{after}</span></span>;
}

// How much of an agent's plan is used, beside its chat's context: its numbers alone, nothing to click
function UsagePill({ usage }: { usage: AgentUsage }) {
  const pct = Math.round(usage.window.pct);
  return (
    <span class={`pane-ctx pane-ctx-plain lvl-${usageLevel(pct)}`} title={agentUsageTitle(usage, Date.now())}>
      <span class="meter" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
      <PillWords text={`${usage.window.label} ${pct}% used`} />
    </span>
  );
}

// The first row in the list's view (a keyed item of it, not a day's line), and its top from the list's top
// (the time of the newest of the items that has one: the past view's end, for the bookmarks after it)
function lastAt(items: readonly PaneItem[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].at) return items[i].at!;
  return 0;
}

function placeIn(list: HTMLElement): { key: string; at: number } | null {
  const top = list.getBoundingClientRect().top;
  for (const row of list.children) {
    const key = (row as HTMLElement).dataset?.key;
    if (key === undefined) continue;
    const r = row.getBoundingClientRect();
    if (r.bottom > top + 1) return { key, at: r.top - top };
  }
  return null;
}
function firstRows(list: HTMLElement): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  for (const row of list.children) {
    const key = (row as HTMLElement).dataset?.key;
    if (key !== undefined && !out.has(key)) out.set(key, row as HTMLElement);
  }
  return out;
}
// Two lists of bookmarks the same (each one's key and words, in order)
function sameMarks(a: readonly Bookmark[], b: readonly Bookmark[]): boolean {
  return a.length === b.length && a.every((m, i) => m.key === b[i].key && m.text === b[i].text);
}
function rangesIn(rows: HTMLElement[], query: string, max: number): Range[] {
  const texts: Text[] = [];
  for (const row of rows) {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT,
      { acceptNode: (n) => (n.parentElement?.closest(FIND_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    while (walk.nextNode()) texts.push(walk.currentNode as Text);
  }
  const q = lowCase(query);
  const starts: number[] = [];
  let length = 0;
  for (const t of texts) {
    starts.push(length);
    length += t.data.length;
  }
  const whole = lowCase(texts.map((t) => t.data).join(""));
  const nodeAt = (pos: number) => {   // (the text node pos is in: the last that starts at or before it)
    let lo = 0, hi = texts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const out: Range[] = [];
  for (let at = q ? whole.indexOf(q) : -1; at >= 0 && out.length < max; at = whole.indexOf(q, at + q.length)) {
    const a = nodeAt(at), b = nodeAt(at + q.length - 1);
    const r = document.createRange();
    r.setStart(texts[a], at - starts[a]);
    r.setEnd(texts[b], at + q.length - starts[b]);
    out.push(r);
  }
  return out;
}
// (marks the rows with matches within half a screen of the view, at most about 1000 at once, as the
// view's (owner: its id); the nth of the one gone to, or the last one it shows: its Range, to go to)
function markFound(list: HTMLElement, hits: readonly FindHit[], now: FindHit | null, query: string, owner: number): Range | null {
  const view = list.getBoundingClientRect();
  const keys = [...new Set(hits.map((h) => h.key))];
  const all: Range[] = [];
  let current: Range | null = null;
  for (const key of keys) {
    const rows = rowsOf(list, key);
    if (!rows.length) continue;
    const top = rows[0].getBoundingClientRect().top, bottom = rows[rows.length - 1].getBoundingClientRect().bottom;
    const near = bottom > view.top - view.height / 2 && top < view.bottom + view.height / 2;
    if (!near && now?.key !== key) continue;
    const ranges = rangesIn(rows, query, 400);
    if (now?.key === key && ranges.length) current = ranges[Math.min(now.n, ranges.length - 1)];
    if (near) all.push(...ranges.filter((r) => r !== current));
    if (all.length > 1000) break;
  }
  setFindMarks(owner, all, current);
  return current;
}
// The rows in view, by their place in the list (findStep starts there)
function viewOf(list: HTMLElement, items: readonly PaneItem[]): { first: number; last: number; order: Map<string, number> } {
  const order = new Map(items.map((it, i) => [String(it.key), i] as [string, number]));
  const top = list.getBoundingClientRect().top, bottom = top + list.clientHeight;
  let first = Infinity, last = -1;
  for (const row of list.querySelectorAll<HTMLElement>(":scope > [data-key]")) {
    const r = row.getBoundingClientRect();
    const i = order.get(row.dataset.key ?? "") ?? -1;
    if (i >= 0 && r.bottom > top && r.top < bottom) {
      first = Math.min(first, i);
      last = Math.max(last, i);
    }
  }
  return { first: first === Infinity ? 0 : first, last: last < 0 ? items.length - 1 : last, order };
}

// The strip under the header, a line each, one under the other, each with a fold arrow and a thin bar: its tasks, when
// it has a task list (TaskStrip), its workflows (WorkflowStrip), then its subagents (AgentStrip), each only when it has
// them. A line unfolds or folds what it says, made only then: the tasks' line its tasks (open.tasks), the subagents'
// line its subagents (open.agents, as the header's Agents tag does). Each is drawn again only when what it shows
// changes, not at each of the chat's looks.
export interface StripOpen {
  tasks: boolean;
  agents: boolean;
}

// Its tasks: folded, a progress bar and "3/7 · what it's on"; unfolded, the tasks as a row's peek shows them (TaskList.tsx)
function TaskStrip({ tasks, open, onToggle }: { tasks: NonNullable<PaneChat["tasks"]>; open: boolean; onToggle: () => void }) {
  const toggle = useRef(onToggle); // (the click as the chat view made it last: a line kept from an earlier look calls that)
  toggle.current = onToggle;
  const next = tasks.items.find((t) => t.status !== "completed")?.subject ?? "";
  const line = `${tasks.done}/${tasks.total} · ${tasks.current || (tasks.done >= tasks.total ? "all done" : `next: ${next}`)}`;
  return useMemo(() => (
    <div class="pane-tasks">
      <button type="button" class="pane-tasks-line" aria-expanded={open} onClick={() => toggle.current()}
        title={keyed(open ? "Fold it" : "Its tasks", "tasks")}>
        <Icon name={I.folded} class={"chevron" + (open ? " open" : "")} />
        <span class="pane-tasks-bar" aria-hidden="true">
          <span style={{ width: `${Math.round((tasks.done / Math.max(1, tasks.total)) * 100)}%` }} />
        </span>
        <span class="pane-tasks-now">{line}</span>
      </button>
      {open ? (
        <div class="pane-tasks-list">
          <TaskList class="pane-tasks-items" items={tasks.items} more={tasks.total - tasks.items.length} />
        </div>
      ) : null}
    </div>
  ), [open, line, open ? JSON.stringify(tasks.items) : ""]);
}

// Its subagents, after its tasks and its workflows: folded, a bar of those done and "Subagents 49/50 · what the running one
// does" (its task, else how many run, else how they ended), the call it's on apart in the working colour; unfolded, its
// subagents as under its row (AgentTree.tsx: what each does now, the newest first, the running ones before, the ones
// that ended before the 5 newest under "Show N Earlier Subagents"; click one for more). Its line says the tasks' key
// (Ctrl+T) only without a task list (withKey), where the key unfolds them.
function AgentStrip({ agents, withKey, open, onToggle, host, post }: {
  agents: NonNullable<PaneChat["agents"]>; withKey: boolean; open: boolean; onToggle: () => void; host: string;
  post: (m: PaneMessage) => void;
}) {
  const [details, setDetails] = useState<Record<string, boolean>>({}); // (a subagent unfolded: its task, steps and report)
  const toggle = useRef(onToggle);
  toggle.current = onToggle;
  const now = Date.now();
  const doing = agentsNow(agents);
  const line = `Subagents ${agents.done}/${agents.total} · ${doing.what}`;
  // (what the header's Agents tag said, before this line said it all: how many did what)
  const tip = `Subagents: ${agents.done} done, ${agents.running} running, ${agents.stopped} stopped${agents.failed ? `, ${agents.failed} failed` : ""}\n` +
    (open ? "Fold it" : "What each of its subagents is doing");
  // (unfolded: its tree, what's unfolded in it and its times as it shows them: drawn again when one of them changes)
  const tree = open ? [JSON.stringify(agents.tree), JSON.stringify(details), ...agents.tree.map((a) => agentStatusText(a, now) +
    (a.status === "running" ? (a.running ?? []).map((r) => (r.since ? ranFor(now - r.since) : "")).join(",") : ""))].join("|") : "";
  return useMemo(() => (
    <div class="pane-tasks pane-agents">
      <button type="button" class="pane-tasks-line" aria-expanded={open} onClick={() => toggle.current()}
        title={withKey ? keyed(tip, "tasks") : tip}>
        <Icon name={I.folded} class={"chevron" + (open ? " open" : "")} />
        <span class="pane-tasks-bar" aria-hidden="true">
          <span style={{ width: `${Math.round((agents.done / Math.max(1, agents.total)) * 100)}%` }} />
        </span>
        <span class="pane-tasks-now">{line}</span>
        {doing.doing ? <span class="pane-tasks-doing">▸ {doing.doing}</span> : null}
      </button>
      {open ? (
        <div class="pane-tasks-list">
          <AgentTree tree={agents.tree} earlier now={now} rowKey="pane" host={host || undefined} opened={details}
            onToggle={(key) => setDetails((was) => ({ ...was, [key]: !was[key] }))}
            onOpenRun={(agentId) => post({ type: "openAgentRun", agentId })} />
        </div>
      ) : null}
    </div>
  ), [open, line, tip, doing.doing, withKey, tree, host]);
}

// Its workflows (Claude Code's Workflow tool), under its tasks' line, over its subagents': a line each for those running
// and those that ended a short while ago (WorkflowTree.tsx: its name, a thin bar, its phase and count, how long it ran
// and its tokens), the ones that ended before under one Earlier line. A click unfolds a run: its phases and their agents,
// made only then. Drawn again only when what it shows changes: a folded line's words (workflowLineKey: its time each
// minute), an unfolded run's anything.
function WorkflowStrip({ workflows, host, post }: {
  workflows: NonNullable<PaneChat["workflows"]>; host: string; post: (m: PaneMessage) => void;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({}); // (a run unfolded, by its id; "": the earlier ones shown)
  const [details, setDetails] = useState<Record<string, boolean>>({}); // (an agent unfolded: its last steps)
  const now = Date.now();
  const { live, earlier } = workflowsShown(workflows, now);
  const shown = [...live, ...(open[""] ? earlier : [])];
  const key = shown.map((r) => (open[r.id] ? `${JSON.stringify(r)}|${Math.floor(now / 60000)}` : workflowLineKey(r, now))).join("\n") +
    `|${earlier.length}|${JSON.stringify(open)}|${JSON.stringify(details)}`;
  const toggle = (id: string) => setOpen((was) => ({ ...was, [id]: !was[id] }));
  return useMemo(() => {
    const line = (r: (typeof shown)[number]) => (
      <div key={r.id} class="wf-run">
        <WorkflowLine run={r} now={now} open={!!open[r.id]} onToggle={() => toggle(r.id)} />
        {open[r.id] ? (
          <div class="pane-tasks-list">
            <WorkflowTree run={r} now={now} rowKey="pane" host={host || undefined} opened={details}
              onToggle={(k) => setDetails((was) => ({ ...was, [k]: !was[k] }))}
              onOpenRun={(agentId) => post({ type: "openAgentRun", agentId })} />
          </div>
        ) : null}
      </div>
    );
    return (
      <div class="pane-workflows">
        {live.map(line)}
        {earlier.length ? (
          <button type="button" class="wf-earlier" aria-expanded={!!open[""]} onClick={() => toggle("")}
            title={open[""] ? "Fold them up again" : "The workflows of this chat that ended a while ago"}>
            <Icon name={I.folded} class={"chevron" + (open[""] ? " open" : "")} />
            {plural(earlier.length, "earlier workflow")}
          </button>
        ) : null}
        {open[""] ? earlier.map(line) : null}
      </div>
    );
  }, [key, host]);
}

// A chat's view (channel: what it says and is told; config: what it starts with; place: the chat page's one, or a
// tile of the dashboard's chat area). A tile's: form, full or its card (row: the card's row, drawn by the area);
// onClose: its Close, for a chat that's gone; onFull: shows it in full (Ctrl+F in its card)
export function ChatView({ channel, config, place, form = "full", row, onClose, onFull }: {
  channel: ChatChannel; config: ChatConfig; place: ViewPlace; form?: "full" | "card"; row?: ComponentChildren; onClose?(): void; onFull?(): void;
}) {
  const card = form === "card" && place === "tile";
  const cardNow = useRef(card); // (as the key handlers, made once, see it)
  cardNow.current = card;
  // its root (.chat-view: its size, its fixed panels' place) and what it has of its page (scope.ts)
  const root = useRef<HTMLDivElement>(null);
  const scope = useViewScope(root, place);
  const post = useMemo(() => (m: PaneMessage) => channel.post(m), [channel]);
  const copyCode = (code: string) => post({ type: "copy", text: clipboardCode(code) });
  const fields = useMemo(() => new FieldHold(), []); // (while nobody sees the view, its focused field has no caret to blink)
  const APP_BINDINGS = useMemo(appBindings, []);
  const [chat, setChat] = useState<PaneChat | null>(null);
  // (the chat as its host last said it: its host says it again at each of its looks, mostly the same, and the view is
  // drawn again only when something in it changed)
  const chatSaid = useRef("");
  // Whose chat it is: Claude's, or another coding agent's (its name where the page names who replies, its icon in the
  // header, its own pickers and choices; what it can't do, and Claude Code's own parts, not shown). Its conversation's
  // facts: none for Claude's chats (the same object, drawing nothing again). Till either is there: as its page began
  const [agentSaid, setAgentSaid] = useState<AgentSaid>(NO_AGENT);
  const agent = useMemo(() => chatAgentOf(chat, agentSaid.agent ? agentSaid : config.agent), [chat?.profileDir, chat?.agent, chat?.agentName, chat?.agentIcon, agentSaid]);
  const acp = agent.acp;
  const who = agent.name;
  const whoNow = useRef(who);   // (for what's made once: the name now)
  whoNow.current = who;
  const acpNow = useRef(acp);
  acpNow.current = acp;
  const can = agent.can;
  const canNow = useRef(can);
  canNow.current = can;
  // (its own settings, picked: each shown so till the agent answers that pick, then what the agent says: picksAnswered)
  const [optionsPicked, setOptionsPicked] = useState<OptionPicks>({});
  const optionSeq = useRef(0);
  const saidOptions = useRef<ReadonlyMap<string, unknown>>(new Map());   // (for its answers' handler, made once)
  saidOptions.current = useMemo(() => new Map((agentSaid.configOptions ?? []).map((o) => [o.id, o.value])), [agentSaid]);
  const pickOption = (o: ChatConfigOption, value: string | boolean) => {
    const seq = ++optionSeq.current;
    const was = saidOptions.current.get(o.id) as string | boolean | undefined;
    setOptionsPicked((picks) => ({ ...picks, [o.id]: { value, seq, was, answered: false } }));
    post({ type: "setOption", id: o.id, value, seq, ...(o.category === "model" ? { model: true } : {}) });
  };
  useEffect(() => setOptionsPicked((picks) => picksSaid(picks, saidOptions.current)), [agentSaid]);
  // (a pick it answered: its own value shows once it says it, or a moment after the answer, whether or not it changed)
  const pickAnswered = Object.values(optionsPicked).some((p) => p.answered);
  useEffect(() => {
    if (!pickAnswered) return;
    const t = setTimeout(() => setOptionsPicked((picks) => picksSaid(picks, saidOptions.current)), PICK_SETTLE_MS);
    return () => clearTimeout(t);
  }, [optionsPicked]);
  const [items, setItems] = useState<PaneItem[]>([]);
  const [more, setMore] = useState(false);
  // (the past view: the items around a message further back, its key and whether there are newer ones before the
  // newest part, chatRead.ts; null: the newest part)
  const [past, setPast] = useState<{ key: string; later: boolean } | null>(null);
  const pastNow = useRef(past);
  pastNow.current = past;
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [loadMissing, setLoadMissing] = useState(false); // (no transcript: it hasn't started yet, or it's gone: a note, not an error)
  // (another agent's chat that's closed, Conversation.reopen: its title, if known, and its Reopen, pressed till the
  // chat comes or says why not)
  const [loadClosed, setLoadClosed] = useState<{ name: string } | null>(null);
  const [reopening, setReopening] = useState(false);
  // (where its page was, VS Code's: a chat moved to the side bar or a tab, or its tab into another window, loads its page
  // anew: it starts with its box, its tab and, once the conversation is drawn, its place as they were. top: undefined once
  // used)
  const kept = useMemo(() => (place === "page" ? channel.kept ?? null : null), []);
  const keptTop = useRef<PageKept["top"] | undefined>(kept?.top);
  const keptRow = useRef(""); // (the row it goes back to, till it's drawn)
  const [tab, setTab] = useState<Tab>(kept?.tab ?? config.tab);
  // the strip under the header (its tasks' and its subagents' lines): what of it is unfolded, folded again for another chat
  const [stripOf, setStripOf] = useState<StripOpen & { chatId: string }>({ chatId: "", tasks: false, agents: false });
  const strip: StripOpen = chat && stripOf.chatId === chat.chatId ? stripOf : { tasks: false, agents: false };
  // (one of them unfolded or folded, from what it is by then: a click and a key in one frame each count)
  const flipStrip = (part: keyof StripOpen) => {
    const chatId = chat?.chatId ?? "";
    setStripOf((was) => {
      const now = was.chatId === chatId ? was : { chatId, tasks: false, agents: false };
      return { ...now, [part]: !now[part] };
    });
  };
  const conversation = tab === "chat" || tab === "steps";
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // Folds (a long text, a step's details): open[key] says, by key ("<key>/out": a command's or a
  // step's output). Unsaid, a long text folds if it was there when the tab first read the chat (but
  // Claude's last reply then); one that comes in while it's open doesn't (you watch it come). Only
  // a click, a search's step into it and Ctrl+O change one: Ctrl+O unfolds every long text and
  // answered question or plan (not a step's details), again: back to how each one was.
  // Which came in later goes by the newest item's own time at that read (at; a view further back: none known till the
  // newest part is read): an SSH host's clock may be minutes off this computer's. Yours on their way are new
  const [allOpen, setAllOpen] = useState(false);
  const beforeAll = useRef<Record<string, boolean>>({});
  const firstRead = useRef<{ at: number; last: string } | null>(null);
  const whole = (key: string, at: number | null | undefined) =>
    open[key] ?? (allOpen || !firstRead.current || key === firstRead.current.last || (at ?? 0) > firstRead.current.at || key.startsWith("pending-"));
  const [text, setText] = useState(kept?.draft ?? "");
  const [askHow, setAskHow] = useState<boolean | "panel">(false);   // (asked how it goes: true, a terminal that takes no text; "panel", a chat that isn't open, last open in VS Code's Claude panel)
  // (warn: it went, but something didn't: the caution colour)
  const [info, setInfo] = useState<{ ok: boolean; message: string; warn?: boolean } | null>(null);
  // Words in the box of a message that may have gone: what's said about it stays over the box till that has other words or
  // sends these; both go once the conversation has the message
  const [may, setMay] = useState<MayHaveGone | null>(kept?.may ?? null);
  const mayHaveGone = (words: string, message: string) => {
    const shows = itemsNow.current;
    setInfo(null);
    setMay({ text: words, message, ...(shows.length && { known: lastKeys(shows) }) });
  };
  const [answering, setAnswering] = useState(0);
  const [stopping, setStopping] = useState(false); // (Stop clicked: "Stopping…" till its turn ends, it says why not, or 15 s)
  const [rcAsking, setRcAsking] = useState(false); // (Remote Control on or off asked: its button waits for the answer)
  // A message on its way (until its result): no second one meanwhile, so a
  // second Enter doesn't send it twice (the ref: two keys before a redraw)
  const [sending, setSending] = useState(false);
  const sendingNow = useRef(false);
  const keptTillSent = useRef(""); // (the box's words as they went, for a message the box keeps till then)
  const holdsSends = useRef(0); // (a copy or takeover on its way, its id: shown as yours, and none other goes meanwhile)
  const [unqueueAsk, setUnqueueAsk] = useState(""); // (Cancel on your message for when this turn ends: asked first, as the view's queued line)
  const answeredWith = useRef(""); // (your reply that answers what a background chat asks: out of the box once it has)
  const noteWith = useRef(""); // (the note of your last answer: back in the box should it not go, warn)
  // Yours on their way, shown after the conversation till it has them (send, pendingTaken)
  const [outgoing, setOutgoing] = useState<PendingSent[]>([]);
  const outgoingNow = useRef<PendingSent[]>([]); // (for the extension's answers: the handler is made once)
  outgoingNow.current = outgoing;
  // Your answers on their way (to what it asks: from here, its row or a notification), shown at once as yours
  const [answersOut, setAnswersOut] = useState<PendingAnswer[]>([]);
  const itemsNow = useRef<PaneItem[]>([]);
  itemsNow.current = items;
  const sentCount = useRef(0);
  const startNext = useRef(false); // (a new chat's task, put in the box: it goes as soon as it's there)
  const [review, setReview] = useState<ReviewAnswer | null>(null);
  const [reviewError, setReviewError] = useState("");
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewAsked, setReviewAsked] = useState(0); // (the extension showed the Review tab)
  const [openFiles, setOpenFiles] = useState<Record<string, boolean>>({});
  const [undoAsk, setUndoAsk] = useState("");
  const [commitOpen, setCommitOpen] = useState(false);
  const [commitText, setCommitText] = useState("");
  const [commitEdited, setCommitEdited] = useState(false);
  const [committing, setCommitting] = useState(false);   // (one on its way: no other till it's answered)
  const [scale, setScale] = useState(config.scale ?? 1.15);
  const [font, setFont] = useState(config.font ?? ""); // (the conversation's and your reply's: talpyDen.chatFont)
  const [shown, setShown] = useState(true); // (the tab in front: its working Talpy moves only then)
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  // Whether the list is at its end. One just made shorter (a prompt to answer under it) is measured as tall as it was till
  // the ResizeObserver below has taken it to its end again: it didn't leave it
  const listTall = useRef(0);
  const atEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - Math.max(el.clientHeight, listTall.current) < 40;
  // Show Earlier: the first item when it was clicked (null: none on its way), and the row to keep in its place on the
  // screen as the answer is drawn (placeIn: the first one in view, its top from the list's)
  const earlierFrom = useRef<string | null>(null);
  const laterFrom = useRef<string | null>(null); // (Show Later: the last item when it was clicked, the same way)
  const keepPlace = useRef<{ key: string; at: number } | null>(null);
  // What came in below while you're scrolled up (the "3 new" badge): the keys there when you
  // left the end, till you're back at it
  const [seen, setSeen] = useState<ReadonlySet<string> | null>(null);
  const seenNow = useRef<ReadonlySet<string> | null>(null);
  // Since you last looked (shared/pane.ts Away): what the chat did since a Talpy Chat window last showed
  // it, one line over the list's bottom when the tab shows it again; a click goes to where you left,
  // scrolling, sending or × closes it
  const [away, setAway] = useState<Away | null>(null);
  // New since … (shared/pane.ts newSinceOf; Plasma's NewSinceLine.qml the same): a thin line in the
  // conversation above the first item since you last looked, where the line's click goes. It comes with
  // Since you last looked, stays after its click and moves when you come back to more; once seen on this tab
  // (in view a moment with the list at rest), it goes when you've been at the newest part a while with the
  // tab in front (one timeout, only then); unseen, it stays. It goes at once when you send a message, and
  // when another tab comes in front (back with new items, Since you last looked's answer puts it there)
  const [newSince, setNewSince] = useState<NewSince | null>(null);
  // (its Recap: the /recap items there when you clicked, so the one it ran is told apart; Claude's own recap)
  const [recapBefore, setRecapBefore] = useState<ReadonlySet<string> | null>(null);
  const [claudeRecap, setClaudeRecap] = useState<{ text: string; at: number } | null>(null);
  // (another agent's chat's: made from its own messages as you click, and it stays so)
  const [ownRecap, setOwnRecap] = useState<RecapLine[] | null>(null);
  // Today, for the lines between days ("Today", "Yesterday"): moved on at midnight, only while
  // the tab shows (one timer, once a day), and when it shows again on another day
  const [today, setToday] = useState(() => Date.now());
  const reply = useRef<HTMLTextAreaElement>(null);
  // Bookmarks (the hover bar's ribbon, the right-click menu, Ctrl+D; Ctrl+Shift+B lists them, Alt+↑ /
  // Alt+↓ go to them): changed here at once, then kept by the extension (pane.py --bookmark: one write
  // at a time, in click order); one that fails is undone, and the line under the tabs says why. An
  // answer's list (a read's, a write's) is taken only once none of yours is on its way, and only a
  // newer one (bookmarks.mjs adoptable: its version only grows)
  const [marks, setMarks] = useState<{ list: Bookmark[]; v: number }>({ list: [], v: 0 });
  const marksNow = useRef(marks);   // (as the message handler and two quick clicks see them)
  const putMarks = (next: { list: Bookmark[]; v: number }) => {
    marksNow.current = next;
    setMarks(next);
  };
  const markBusy = useRef(0);   // (writes on their way)
  const markOps = useRef(new Map<number, { key: string; on: boolean; entry: Bookmark }>());
  const markId = useRef(0);
  const chatIdNow = useRef("");
  chatIdNow.current = chat?.chatId ?? "";
  const [marksOn, setMarksOn] = useState(false);   // (their list, open)
  const [markGoing, setGoing] = useState("");   // (one further back than what's shown, read for now: "Going there…")
  const [settled, setSettled] = useState<Readonly<Record<string, "gone">>>({});   // (what a read for one found)
  const [current, setCurrent] = useState("");   // (the one gone to last: framed in the list)
  const [pendingJump, setPendingJump] = useState<{ key: string; close: boolean } | null>(null);   // (to go to once it's drawn)
  const hoverKey = useRef("");   // (the message the hover bar is on)

  // Side questions (Claude's /btw, beside the chat: SidePanel): asked here, shown at once as on their way
  // (asked) till the chat's list (pane.py's, newer versions only: newerSides) has them, several at once;
  // one removed is hidden at once (removing) till its answer's list comes. The panel's open (made only
  // then) and its pick are kept for every Talpy Chat (the extension's); a remembered open one opens only
  // where it sits beside the chat (over it, it would hide each chat you open). (A tile's size is its root's, known once
  // it's laid out: then, before it's drawn)
  const [sideOpen, setSideOpen] = useState(() => !!config.side?.open && !config.fresh && scope.width() >= SIDE_WIDE);
  const [sideWide, setSideWide] = useState(() => scope.width() >= SIDE_WIDE);
  useLayoutEffect(() => {
    if (place !== "tile") return;
    const wide = scope.width() >= SIDE_WIDE;
    setSideWide(wide);
    if (wide && !!config.side?.open && !config.fresh) setSideOpen(true);
  }, []);
  const [sides, setSides] = useState<{ list: Side[]; v: number }>({ list: [], v: 0 });
  const sidesNow = useRef(sides);
  const putSides = (next: { list: Side[]; v: number }) => {
    sidesNow.current = next;
    setSides(next);
  };
  const [asked, setAsked] = useState<AskedSide[]>([]);
  const askedNow = useRef(asked);
  askedNow.current = asked;
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  // (folded or unfolded here, pane.py's answer on its way: id -> folded)
  const [folding, setFolding] = useState<ReadonlyMap<string, boolean>>(new Map());
  const foldOps = useRef(new Map<number, string>());
  const sideOps = useRef(new Map<number, string[]>());   // (removes on their way: the ids each one hides)
  const sideId = useRef(0);
  const [askedCount, setAskedCount] = useState(0);
  const [sidePick, setSidePick] = useState<SidePick>(() => sidePickOf(config.side?.pick) ?? "");
  // (its width beside the chat, an agent's chat's in its place the same: its edge dragged (SideGrip), kept for every
  // Talpy Chat as the rest; 0: the usual one, styles.css's --side-w)
  const [sideW, setSideW] = useState(() => sideWidthOf(config.side?.width) ?? 0);
  const keepSideW = (w: number) => {
    setSideW(w);
    post({ type: "sidePrefs", width: w });
  };
  // (the prompt's box as tall as its upper edge was dragged, for every Talpy Chat too; 0: its automatic height)
  const [askH, setAskH] = useState(() => askHeightOf(config.askHeight) ?? 0);
  const keepAskH = (h: number) => {
    setAskH(h);
    post({ type: "askHeight", height: h });
  };
  const [pickOpen, setPickOpen] = useState(false);
  const [sideNote, setSideNote] = useState<{ text: string; ok: boolean } | null>(null);
  const sideDraft = useRef("");
  // Ask from Here (a message's right-click menu): side questions, Explain This too, see the chat from that
  // message's turn on (pane.py --part says where that starts and what it costs: the panel's line, and a
  // line in the chat above that message while a part is picked). The panel's for
  // this chat while the page shows it; another chat, or × on its line, goes back to all of it. partAsk:
  // the latest --part asked (an earlier answer that comes after it is dropped)
  const [sidePart, setSidePart] = useState<SidePart | null>(null);
  const partAsk = useRef(0);
  const tabsRow = useRef<HTMLDivElement>(null);
  const shownSides = useMemo(() => {
    const list = sidesShown(sides.list, asked, removing);
    return folding.size ? list.map((s) => (folding.has(s.id) && folding.get(s.id) !== !!s.folded ? { ...s, folded: folding.get(s.id) } : s)) : list;
  }, [sides, asked, removing, folding]);
  // (a new chat has none till it's started; before the extension says which chat, its page does: so a panel
  // kept open is there from the first frame, and the chat's column doesn't move once it's drawn)
  // (Claude Code's side questions: another agent's chat has none)
  const sideCan = (chat ? !chat.fresh && !chat.starting : !config.fresh) && can.sideQuestions;
  const sideShows = sideOpen && sideCan;
  // The agent panel (Open Its Chat on an unfolded agent: AgentPanel): a subagent's own chat in the side questions' place
  // while it's open (they come back as they were once it closes), read by the extension only meanwhile (agentOpen,
  // agentClose); your words for it go to the main chat (agentRelay). Its conversation is the panel's alone (a store it
  // watches): a step of the agent's draws the panel, none of this view
  const [agentId, setAgentId] = useState("");
  const agentIdNow = useRef(agentId);
  agentIdNow.current = agentId;
  const agentAnswer = useMemo(() => createStore<AgentConversation | null>(null), []);
  const [agentRelay, setAgentRelay] = useState<{ sending: boolean; sent: { n: number; text: string }; note: AgentRelayNote | null }>({ sending: false, sent: NONE_SENT, note: null });
  // (its box's words, each agent's, kept while the panel is closed or on another agent, as sideDraft keeps the side
  // questions'; your words on their way, each one's agent by its id: an answer is the panel's only while it shows that one)
  const agentDrafts = useRef(new Map<string, string>());
  const relaysOut = useRef(new Map<number, { agentId: string; text: string }>());
  const relaySeq = useRef(0);
  const agentShows =!!agentId && !!chat && !chat.fresh && !chat.starting && !card;
  const panelBeside = (sideShows || agentShows) && sideWide;
  useEffect(() => {   // (beside the chat or over it, as the view is now: only while it's open)
    if (!sideOpen && !agentId) return undefined;
    const sized = () => setSideWide(scope.width() >= SIDE_WIDE);
    sized();
    return scope.onResize(sized);
  }, [sideOpen, !!agentId]);
  useEffect(() => {
    if (!sideNote) return undefined;
    const t = setTimeout(() => setSideNote(null), 12000);
    return () => clearTimeout(t);
  }, [sideNote]);
  useEffect(() => {   // (another chat: its side questions see all of it)
    partAsk.current = 0;
    setSidePart(null);
  }, [chat?.chatId]);
  // Opened or closed with its toggle, its ×, Esc in it: kept (keep false: hidden for a moment, over the chat,
  // for what you went to under it: the box, a tab, the bookmarks)
  const openSide = () => {
    const wide = scope.width() >= SIDE_WIDE;
    closeAgent(false);   // (in its place)
    setSideWide(wide);
    setQuoteAt(null);
    if (!wide) setMarksOn(false);   // (over the chat: their card would be under it)
    if (!sideOpen) post({ type: "sidePrefs", open: true });
    setSideOpen(true);
  };
  const closeSide = (keep = true) => {
    setSideOpen(false);
    setPickOpen(false);
    if (keep) {
      post({ type: "sidePrefs", open: false });
      reply.current?.focus();
    }
  };
  const pickSide = (pick: SidePick) => {
    setSidePick(pick);
    post({ type: "sidePrefs", pick });
  };
  // Open Its Chat: the panel on that agent (beside the chat or over it, as the side questions), read from now; closed
  // (its ×, Esc in it, the side questions opened, another chat), its read ends (focus: back to the reply box). A card
  // (Open Its Chat on the dashboard, its tile a card) shows its tile in full first, this same view, the panel in it: its
  // read is asked for as it turns full (the effect on card below)
  const openAgent = (id: string) => {
    if (card && !onFull) return;
    if (card) onFull!();
    const wide = scope.width() >= SIDE_WIDE;
    setSideWide(wide);
    setQuoteAt(null);
    setPickOpen(false);
    if (!wide) setMarksOn(false);   // (over the chat: their card would be under it)
    if (id !== agentIdNow.current) {
      agentAnswer.set(null);
      setAgentRelay({ sending: false, sent: NONE_SENT, note: null });
    }
    agentIdNow.current = id;
    setAgentId(id);
    if (!card) post({ type: "agentOpen", agentId: id });
  };
  // (its tile turned into its card with the panel open: the panel isn't drawn there, so its read ends; in full again,
  // the panel's back, read again. Nothing as it's first drawn)
  const wasCard = useRef(card);
  useEffect(() => {
    if (wasCard.current === card) return;
    wasCard.current = card;
    if (agentIdNow.current) post(card ? { type: "agentClose" } : { type: "agentOpen", agentId: agentIdNow.current });
  }, [card]);
  const closeAgent = (focus = true) => {
    if (!agentIdNow.current) return;
    agentIdNow.current = "";
    setAgentId("");
    agentAnswer.set(null);
    post({ type: "agentClose" });
    if (focus) reply.current?.focus();
  };
  const agentOpenNow = useRef(openAgent);
  agentOpenNow.current = openAgent;
  const agentOpener = useMemo(() => (id: string) => agentOpenNow.current(id), []);
  const agentTookNow = useRef((a: AgentConversation) => {
    if (a.agentId !== agentIdNow.current) return;   // (one closed meanwhile)
    const was = agentAnswer.get();
    agentAnswer.set(a.ok ? { ...a, items: reuseItems(was?.ok ? was.items ?? [] : [], a.items ?? []) } : a);
  });
  const agentChat = useRef(chat?.chatId);
  useEffect(() => {   // (another chat in this view: its own agents, none open)
    if (agentChat.current && chat?.chatId && chat.chatId !== agentChat.current) closeAgent(false);
    if (chat?.chatId) agentChat.current = chat.chatId;
  }, [chat?.chatId]);
  useEffect(() => {
    if (!agentRelay.note) return undefined;
    const t = setTimeout(() => setAgentRelay((was) => ({ ...was, note: null })), 12000);
    return () => clearTimeout(t);
  }, [agentRelay.note]);
  const relayAgent = (text: string) => {
    if (!agentId || agentRelay.sending) return;
    const id = ++relaySeq.current;
    relaysOut.current.set(id, { agentId, text });
    setAgentRelay((was) => ({ ...was, sending: true, note: null }));
    post({ type: "agentRelay", agentId, text, id });
  };
  // A question: shown at once at the list's end, on its way (each one goes on its own: none waits for another);
  // from: about the part of the chat from that message's turn on (the panel's part; "": all of it)
  const askSide = (q: string, pick: SidePick = sidePick, from: string = sidePart?.key ?? "") => {
    const text = q.trim();
    if (!text || !chat || chat.fresh || chat.starting) return;
    const id = ++sideId.current;
    setAsked((was) => [...was, { local: id, q: text, pick, at: Date.now(), ...(from ? { since: from } : {}) }]);
    setAskedCount((n) => n + 1);
    post({ type: "sideAsk", id, text, pick, ...(from ? { from } : {}) });
  };
  // Where a part from that message starts (pane.py --part, its answer: sideTookNow); Ask from Here opens the
  // panel for it
  const partFor = (key: string) => {
    const id = ++sideId.current;
    partAsk.current = id;
    post({ type: "sidePart", id, key });
  };
  const askFrom = (it: PaneItem) => {
    if (!sideCan || !fromKeyOk(it.key)) return;
    openSide();
    partFor(it.key);
  };
  // (× on the panel's line: all of the chat again)
  const wholeChat = () => {
    partAsk.current = 0;
    setSidePart(null);
  };
  // A click on a question's ›: folded to its question (or unfolded) at once, kept by pane.py (every window,
  // Plasma's too); one this page asked that pane.py doesn't list yet has nothing to keep
  const foldSide = (s: ShownSide, on: boolean) => {
    if (s.local !== undefined || !/^[0-9a-f]{12}$/.test(s.id)) return;
    const id = ++sideId.current;
    foldOps.current.set(id, s.id);
    setFolding((was) => new Map(was).set(s.id, on));
    post({ type: "sideFold", id, side: s.id, on });
  };
  // Removed: hidden at once; one this page asked that's still on its way, once it's there (gone)
  const removeSides = (ids: string[], which: string) => {
    const id = ++sideId.current;
    sideOps.current.set(id, ids);
    setRemoving((was) => new Set([...was, ...ids]));
    post({ type: "sideRemove", id, side: which });
  };
  const removeSide = (s: ShownSide) => {
    if (s.local !== undefined) setAsked((was) => was.flatMap((a) => (a.local !== s.local ? [a] : a.error ? [] : [{ ...a, gone: true }])));
    else removeSides([s.id], s.id);
  };
  const removeAllSides = () => {
    setAsked((was) => was.flatMap((a) => (a.error ? [] : [{ ...a, gone: true }])));
    removeSides(sidesNow.current.list.map((s) => s.id), "all");
  };
  // Ask Again (one with no answer): it goes, and the same question is asked again on the pick now, about
  // what it was asked about (from the same message, or all of the chat)
  const againSide = (s: ShownSide) => {
    removeSide(s);
    askSide(s.q, sidePick, s.since ?? "");
  };
  // Ask with the whole chat (one answered about a part): the same question again, about all of it, on the
  // pick now; the one about the part stays
  const askWholeSide = (s: ShownSide) => askSide(s.q, sidePick, "");
  // pane.py's answer: an asked one's place is its own item now (one that never got there says why); a
  // removed one's ids shown again unless its list is without them; the chat's list, if it's newer. A part
  // (the latest asked, this chat's): the panel's; none, all of the chat, and why
  const sideTookNow = useRef((_m: Extract<PaneHostMessage, { type: "side" }>) => {});
  sideTookNow.current = (m) => {
    if (m.kind === "part") {
      if (m.id !== partAsk.current || m.chatId !== chatIdNow.current) return;
      partAsk.current = 0;
      if (m.ok && m.part) setSidePart(m.part);
      else if (m.ok || m.missing) {
        setSidePart(null);
        setSideNote({ text: m.ok ? SIDE_FROM_COMPACTED : SIDE_FROM_GONE, ok: true });
      } else setSideNote({ text: m.message || "That didn't work", ok: false });
      return;
    }
    if (m.kind === "fold") {
      const sid = foldOps.current.get(m.id);
      foldOps.current.delete(m.id);
      if (sid !== undefined) setFolding((was) => { const next = new Map(was); next.delete(sid); return next; });
      if (!m.ok) setSideNote({ text: m.message || "That didn't work", ok: false });
    } else if (m.kind === "ask") {
      const a = askedNow.current.find((x) => x.local === m.id);
      if (a?.gone && m.side && m.sides.some((s) => s.id === m.side!.id)) removeSides([m.side.id], m.side.id);   // (removed while on its way)
      setAsked((was) => was.flatMap((x) => (x.local !== m.id ? [x] : m.side || x.gone ? [] : [{ ...x, error: m.message || "Claude couldn't answer it" }])));
    } else {
      const ids = sideOps.current.get(m.id) ?? [];
      sideOps.current.delete(m.id);
      setRemoving((was) => new Set([...was].filter((x) => !ids.includes(x))));
      if (!m.ok) setSideNote({ text: `Couldn't remove it: ${m.message || "that didn't work"}`, ok: false });
    }
    if (m.chatId === chatIdNow.current && newerSides(m.sides, m.sidesV, sidesNow.current.v)) putSides({ list: m.sides, v: m.sidesV });
  };

  // Pictures pasted into the reply: saved by the extension (an SSH host's chat
  // gets a copy there once you say so), then named in it as [Image: path]
  const [thumbs, setThumbs] = useState<Record<string, string>>({}); // path -> the picture, to show
  // (an SSH host's: those pasted or dropped that wait for your Copy, each with the place it goes to)
  const [offer, setOffer] = useState<{ url: string; mime: string; at: number }[]>([]);
  const [saving, setSaving] = useState(0);
  const pending = useRef(new Map<string, Incoming>());
  // Enter while one is on its way: what's in the box goes once it's in (goes: text, the box as it was then with what
  // came in since; changed by anything else, it doesn't go by itself; asked: what it answers, answersNow)
  const [goes, setGoes] = useState<{ text: string; how: SendHow; afterTurn: boolean; now: boolean; asked: string } | null>(null);
  // The one that came goes into the box, at its place (null: it couldn't be had, or you took none: nothing goes by itself)
  const cameTo = (id: string, words: string | null) => {
    const at = pending.current.get(id)?.at ?? Infinity;
    setSaving((n) => Math.max(0, n - 1));
    if (words === null) {
      pending.current.delete(id);
      setGoes(null);
      return;
    }
    setText((t) => {
      const put = putIn(t, at, words);
      cameIn(pending.current, id, put);
      return put.text;
    });
    setGoes((w) => w && { ...w, text: putIn(w.text, at, words).text });
    reply.current?.focus();
  };
  const pasted = (e: ClipboardEvent) => {
    const files = [...(e.clipboardData?.items ?? [])].filter((i) => i.kind === "file" && i.type.startsWith("image/"))
      .map((i) => i.getAsFile()).filter((f): f is File => !!f);
    if (!files.length || e.clipboardData?.getData("text/plain")) return; // (text pastes as text)
    e.preventDefault();
    void attachFiles(files);
  };
  // What the box offers as you type (/ commands and skills, @ files) and ↑ / ↓
  // through your prompts, this chat's first (promptHistory), then your past ones
  // in its folder (pane.py --complete, asked again after a minute)
  const [offers, setOffers] = useState<Offers | null>(null);
  const offersNow = useRef<Offers | null>(null);   // (as the message handler sees them)
  const offersAt = useRef(0);
  const [cursor, setCursor] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const [offerAt, setOfferAt] = useState(0);
  const historyAt = useRef(-1);
  const historyDraft = useRef("");
  const askOffers = () => {
    if (Date.now() - offersAt.current < 60000) return;
    offersAt.current = Date.now();
    post({ type: "complete" });
  };
  // (what the chat uses now: the conversation's, then each pick of /model or /effort's list as it's set)
  const [chatOptions, setChatOptions] = useState<ChatOptions | null>(null);
  const picking = useRef<{ kind: "model" | "effort"; value: string; said: string } | null>(null);
  const offered = suggestFor(text.slice(0, cursor), offers, dismissed, chat, chatOptions);
  // A / command sent before the offers (each command's kind) were read (else /model would go as a message, and save your
  // default model): the words Enter was pressed on, sent once they're in, a line saying so meanwhile. yours: they were in
  // the box, and are out of it till then (back in it if they can't go: Cancel, the offers couldn't be read, or the command
  // can't run here). Not read: Enter again sends them as they are. asked: what the box answered then (answersNow)
  const [reading, setReadingNow] = useState<{ typed: string; how: SendHow; afterTurn: boolean; yours: boolean; asked: string } | null>(null);
  const readingNow = useRef<typeof reading>(null);   // (as the message handler sees it)
  const setReading = (w: typeof reading) => {
    readingNow.current = w;
    setReadingNow(w);
  };
  // What your words in the box answer now ("": nothing asked, they go as a message). What waited since Enter goes by
  // itself only as what it was then: a prompt that came meanwhile isn't answered by words meant for the chat, nor the
  // next one by an answer to the last
  const asks = replyAnswers(chat);
  const answersNow = useRef("");
  answersNow.current = asks ? `${asks}|${askKeyOf(chat!.permission!)}` : "";
  const answersElse = (was: string) => was === answersNow.current ? ""
    : was ? "What it asked has changed, so your answer wasn't sent. Press Enter to send it now"
    : `${whoNow.current} asks you something now, so your message wasn't sent. Press Enter to answer with it`;
  const offersFailed = useRef(false);
  const typedIn = useRef("");   // (a command on its way to its terminal: out of the box once it's there)
  useEffect(() => {
    if (offered.token && Date.now() - offersAt.current >= 60000) askOffers();
  }, [offered.token]);
  useEffect(() => setOfferAt(0), [offered.token, offered.items.length]);
  // New text for the box (an offer taken, a prompt of your history, a chip, a quote…) with the caret at `at`: put there as
  // the box shows the text (the layout effect after it's drawn), never a frame later, when a key pressed since (a select
  // all, then Delete) would have it move under that key
  const caretAfter = useRef<{ text: string; at: number; focus: boolean } | null>(null);
  const putText = (next: string, at = next.length, focus = false) => {
    setText(next);
    setCursor(at);
    const box = reply.current;
    if (box && box.value === next) {   // (the same text: nothing is drawn again)
      caretAfter.current = null;
      if (focus) box.focus();
      box.setSelectionRange(at, at);
    } else caretAfter.current = { text: next, at, focus };
  };
  useLayoutEffect(() => {
    const want = caretAfter.current, box = reply.current;
    if (!want || !box) return;
    caretAfter.current = null;
    if (box.value !== want.text) return;
    if (want.focus) box.focus();
    box.setSelectionRange(want.at, want.at);
  });
  const take = (sug: Suggestion) => {
    const next = text.slice(0, offered.start) + sug.insert + text.slice(cursor);
    putText(next, offered.start + sug.insert.length);
    if (sug.run) {   // (a model or effort of the picker's list: set at once)
      setDismissed(next);
      send("auto", false, next);
    }
  };
  // (the list as it was at the first ↑: the conversation can change while you go through it)
  const historyList = useRef<string[]>([]);
  const historyStep = (step: number): boolean => {
    if (historyAt.current < 0) historyList.current = promptHistory(items, outgoing, offers?.history ?? []);
    const list = historyList.current;
    if (!list.length) return false;
    if (historyAt.current < 0) historyDraft.current = text;
    const next = Math.max(-1, Math.min(list.length - 1, historyAt.current + step));
    if (next === historyAt.current) return true;
    historyAt.current = next;
    putText(next < 0 ? historyDraft.current : list[next]);
    return true;
  };

  // Suggested replies (talpyDen.suggestReplies): chips above the box once Claude's turn is over
  // (chipsOf: its question's answers, then your usual replies after a turn that ended so), and
  // what you type completed in grey from your usual replies (completionOf; Tab or → takes it)
  const [suggest, setSuggest] = useState(config.suggest !== false);
  const [turn, setTurn] = useState<{ ended: TurnEnded | null; over: boolean; asks: Asks | null; predicted?: string | null }>({ ended: null, over: false, asks: null });
  // How full its context is (the header's tag), Claude's turn so far (the working line's end)
  // (asks: another agent's chat's, as its own page has them: a plan whole, a link's whole address)
  const [soFar, setSoFar] = useState<{ context: ContextLeft | null; turn: TurnSoFar | null; shells: BackgroundShell[]; asks: PermissionAsk[] }>({ context: null, turn: null, shells: [], asks: [] });
  const [usual, setUsual] = useState<UsualReplies | null>(null);
  const usualAt = useRef(0);
  const askUsual = () => {   // (pane.py --replies: once a tab, again after a send a minute later)
    if (!suggest || Date.now() - usualAt.current < 60000) return;
    usualAt.current = Date.now();
    post({ type: "replies" });
  };
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set()); // (Don't Suggest This: gone at once)
  const ignored = useRef(0);
  const chipsSeen = useRef<ReplyChip[]>([]); // (the chips this turn showed: typing hides them, a send still counts)
  const [restUntil, setRestUntil] = useState(0); // (backing off: no chips till then)
  useEffect(() => {
    if (!restUntil) return undefined;
    const t = setTimeout(() => setRestUntil(0), Math.max(0, restUntil - Date.now()));
    return () => clearTimeout(t);
  }, [restUntil]);
  const sentAt = useRef(0);
  const [focused, setFocused] = useState(false);
  const [chipMenu, setChipMenu] = useState<{ chip: ReplyChip; x: number; y: number } | null>(null);
  const [editMenu, setEditMenu] = useState<EditAt | null>(null);   // (the right-click menu, editGroups)
  // The context tag's menu (a click on it): Compact Now, with what it must keep; Continue in a New Chat
  // (handoff: asked, Claude's note awaited; then a new chat in this folder with it in its box). What it's under: the
  // tag, or Compact Now… under the box
  const [ctxMenu, setCtxMenu] = useState<HTMLElement | null>(null);
  const [keep, setKeep] = useState("");
  const [handoff, setHandoff] = useState(false);
  useEffect(() => {
    if (!chipMenu && !editMenu && !ctxMenu) return undefined;
    // (a press elsewhere, the window's focus gone and Esc close it: ContextMenu.tsx. Here, a scroll in the view (not the
    // menu's own): a tile's menu stays while another tile's chat comes in below. A tile's, in its tile: a tile under its
    // least size scrolls, its view moving under the menu, placed in the window)
    const close = (e: Event) => {
      if ((e.target as Element | null)?.closest?.(POPUPS)) return;
      setChipMenu(null);
      setEditMenu(null);
      setCtxMenu(null);
    };
    // (from the next frame on: a scroll just before it opened, the box brought into a short window's view, is said then)
    const scrolls: Window | HTMLElement | null = place === "page" ? window : root.current?.closest<HTMLElement>(".area-tile") ?? root.current;
    const frame = requestAnimationFrame(() => scrolls?.addEventListener("scroll", close, true));
    return () => {
      cancelAnimationFrame(frame);
      scrolls?.removeEventListener("scroll", close, true);
    };
  }, [chipMenu, editMenu, ctxMenu]);

  // The microphone: record, then whisper writes it down on this computer. The recorder keeps DICTATE_MAX_S: once they're
  // over, what there is is written down by itself, and the line under the box says so
  const [dictating, setDictating] = useState<"" | "starting" | "recording" | "writing" | "model" | "setup">("");
  const [recordedAt, setRecordedAt] = useState(0);
  const [offerModel, setOfferModel] = useState(""); // (the engine that needs one)
  const [offerSetup, setOfferSetup] = useState(0); // (MB it downloads)
  const [, tickRecording] = useState(0);
  useEffect(() => {
    if (dictating !== "recording") return undefined;
    const t = setInterval(() => {
      if (Date.now() - recordedAt < DICTATE_MAX_S * 1000) return tickRecording((n) => n + 1);
      clearInterval(t);
      post({ type: "dictate", action: "toggle" });
      setInfo({ ok: true, message: "Stopped at five minutes. Dictate again to go on." });
    }, 1000);
    return () => clearInterval(t);
  }, [dictating, recordedAt]);

  // Dropped on the tab: files from VS Code's Explorer (held Shift) by their
  // paths (a picture goes in as one, a file is named), pictures from
  // elsewhere as pasted ones; the screenshot button: a region you pick
  const [dragging, setDragging] = useState(false);
  const pendingAt = (at = reply.current?.selectionStart ?? text.length, url = ""): string => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pending.current.set(id, { at, url });
    setSaving((n) => n + 1);
    return id;
  };
  // files by their paths (dropped from the Explorer, or picked with +)
  const attachPaths = (paths: string[]) => {
    for (const path of paths) post({ type: "attach", id: pendingAt(), path });
  };
  const savePicture = (id: string, p: { url: string; mime: string }) => post({ type: "picture", id, mime: p.mime, data: p.url.slice(p.url.indexOf(",") + 1) });
  // Files pasted or dropped, as the page has them (what's in them): each picture in turn, on an SSH host once you say
  // so; another file by its path, as one picked with +, where the page can tell it (pathOf: the app's, of one you
  // dropped). The others can't be named from here: the line says which were left out, and why
  const attachFiles = async (files: File[], pathOf?: (f: File) => string) => {
    const at = reply.current?.selectionStart ?? text.length;
    const takes = files.filter((f) => can.pictures && PICTURE_TYPES.includes(f.type));
    const paths = files.map((f) => (PICTURE_TYPES.includes(f.type) ? "" : pathOf?.(f) ?? ""));
    const left = files.filter((f, i) => !takes.includes(f) && !paths[i]);
    if (left.length) {
      const why = !left.some((f) => f.type.startsWith("image/")) ? words(shell).dropFiles
        : can.pictures ? `${who} takes PNG, JPEG, WebP and GIF pictures` : `${who} doesn't take pictures`;
      setInfo({ ok: false, message: left.length < files.length ? `Not added: ${left.map((f) => f.name).join(", ")}. ${why}` : why });
    }
    const asks = !!chat?.host;
    // (their places now, all in the order they came, while the pictures are read: Enter waits for them)
    const ids: string[] = [];
    files.forEach((f, i) => {
      if (paths[i]) post({ type: "attach", id: pendingAt(at), path: paths[i] });
      else if (!asks && takes.includes(f)) ids.push(pendingAt(at));
    });
    const read = await Promise.all(takes.map((f) => new Promise<string>((done) => {
      const reader = new FileReader();
      reader.onloadend = () => done(typeof reader.result === "string" ? reader.result : "");
      reader.readAsDataURL(f);
    })));
    const pictures = read.map((url, i) => ({ url, mime: takes[i].type, at }));
    if (pictures.some((p) => !p.url)) setInfo({ ok: false, message: "A picture couldn't be read" });
    if (asks) setOffer((was) => [...was, ...pictures.filter((p) => p.url)]);
    else pictures.forEach((p, i) => {
      const its = pending.current.get(ids[i]);
      if (its) its.url = p.url;
      if (p.url) savePicture(ids[i], p);
      else cameTo(ids[i], null);
    });
  };
  // What's dragged over the box: files (from VS Code's Explorer, a file manager) are the box's to take; words, a link are
  // the text box's own, dropped where the caret shows
  const dragsFiles = (e: DragEvent) => !!e.dataTransfer?.types.some((t) => t === "Files" || t === "CodeFiles" || t === "application/vnd.code.uri-list");
  const dropped = (e: DragEvent) => {
    setDragging(false);
    const dt = e.dataTransfer;
    const paths = dt ? droppedPaths(dt.getData("text/uri-list") || dt.getData("application/vnd.code.uri-list")) : [];
    if (!dt || (!paths.length && !dragsFiles(e))) return;
    e.preventDefault();
    if (paths.length) attachPaths(paths);
    else void attachFiles(Array.from(dt.files ?? []), window.TALPY_FILES?.pathOf);
  };
  const screenshot = () => {
    post({ type: "screenshot", id: pendingAt() });
  };
  const micText = dictating === "recording" ? `Stop: Write It Down · ${Math.max(1, Math.round((Date.now() - recordedAt) / 1000))}s`
    : dictating === "starting" ? "Starting the microphone…"
    : dictating === "writing" ? "Writing it down…" : dictating === "model" ? "Downloading the speech model…"
    : dictating === "setup" ? "Setting up dictation (a few minutes)…" : "Dictate";
  // Changes side by side or one after the other: talpyDen.diffSideBySide
  const [split, setSplit] = useState(config.split !== false);
  const sideBySide = (next: boolean) => {
    setSplit(next);
    post({ type: "diffLayout", split: next });
  };

  // The conversation's width (talpyDen.chatWidth): the view's whole width, or a column of a reading width in its middle
  // (column); its ⋯'s Readable Column sets it, for every chat
  const [column, setColumn] = useState(!!config.column);
  // Talpy still (talpyDen.talpyLevel): the working line's Talpy shows his state without moving
  const [still, setStill] = useState(!!config.still);
  // The clock (talpyDen.clock): 12-hour, or 24-hour, set before anything below reads a time
  const [hour12, setHour12] = useState(!!config.hour12);
  setClock(hour12 ? "12h" : "24h");
  const readable = (next: boolean) => {
    setColumn(next);
    post({ type: "chatWidth", column: next });
  };

  // A− / A+ and Ctrl+wheel: the text size, kept in talpyDen.chatTextScale (the app's keys too: Plasma's Ctrl+= / Ctrl+-,
  // and Ctrl+0, as it was: step 0)
  const zoom = (step: number) => {
    const i = TEXT_SCALES.findIndex((v) => v >= scale - 0.001);
    const at = i < 0 ? TEXT_SCALES.length - 1 : i;
    const next = step === 0 ? textScale(undefined) : TEXT_SCALES[Math.max(0, Math.min(TEXT_SCALES.length - 1, at + step))];   // (undefined: the default)
    setScale(next);
    post({ type: "textSize", scale: next });
  };
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;

  // (the page's focused element; a tile's, only while it's in the tile)
  const focusedHere = (): Element | null => {
    const at = document.activeElement;
    return place === "page" || (!!at && !!root.current?.contains(at)) ? at : null;
  };
  useEffect(() => {
    const onMessage = (m: PaneHostMessage) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "chat") {
        const said = JSON.stringify(m.chat);
        if (said !== chatSaid.current) {
          chatSaid.current = said;
          setChat(m.chat);
        }
      }
      else if (m.type === "textSize") setScale(m.scale);
      else if (m.type === "font") setFont(m.family);
      else if (m.type === "visible") {
        setShown(m.visible);
        // (nothing moves while another tab is in front: the page's beat, the chat page's to say; a tile's own Talpy holds
        // still by shown, as the dashboard's page says for its beat)
        if (place === "page") beatShown(m.visible);
        fields.seen(focusedHere(), m.visible);   // (no caret blinks either)
        if (!m.visible) {
          setAway(null);   // (shown again: what it did meanwhile, asked again)
          setNewSince((was) => newSinceAfterHide(was));
        }
      }
      else if (m.type === "away") {
        setAway(m.away);
        setNewSince((was) => newSinceOf(m.away, was));
      }
      else if (m.type === "findAll") {   // (the find bar's matches in what it doesn't show: the newest ask's alone)
        if (m.id === farAsk.current) setFar((was) => (was ? { ...was, before: m.before, after: m.after, done: m.done } : was));
      }
      else if (m.type === "prefill") {   // (a new chat's box: Continue in a New Chat's note, to read and send)
        setText(m.text);
        window.setTimeout(() => reply.current?.focus(), 0);
      }
      else if (m.type === "putBack") {   // (another agent's message that won't go, or a note: back in the box, before what's typed)
        setText((t) => m.text + (t.trim() ? "\n" + t : ""));
        if (m.maybe) mayHaveGone(m.text, m.message);
        else if (m.message) setInfo({ ok: false, message: m.message });
      }
      else if (m.type === "focusReply")   // (opened: to write in; it asks you something: out of the box, typing won't answer it)
        window.setTimeout(() => {
          if (m.asking) (focusedHere() as HTMLElement | null)?.blur();
          else if (!root.current?.querySelector(".pane-made-player.big")) reply.current?.focus(); // (a video fills the chat: not under it)
        }, 0);
      else if (m.type === "diffLayout") setSplit(m.split);
      else if (m.type === "chatWidth") setColumn(m.column);
      else if (m.type === "still") setStill(m.on);
      else if (m.type === "clock") setHour12(m.hour12);
      else if (m.type === "askHeight") setAskH(m.height);
      else if (m.type === "picked") attachPaths(m.paths);
      else if (m.type === "picture") {
        const url = pending.current.get(m.id)?.url;
        if (!m.path) {
          if (m.error) setInfo({ ok: false, message: m.error });
        } else if (!canNow.current.pictures) {   // (a picture picked for an agent that takes none: not put in)
          setInfo({ ok: false, message: `${whoNow.current} doesn't take pictures` });
        } else if (url) setThumbs((t) => ({ ...t, [m.path]: url }));
        cameTo(m.id, m.path && canNow.current.pictures ? `[Image: ${m.path}]` : null);
      }
      else if (m.type === "offers") {
        setOffers(m.offers);
        offersNow.current = m.offers;
        offersFailed.current = !m.offers;
        const waited = readingNow.current, why = waited ? answersElse(waited.asked) : "";
        setReading(null);
        if (waited && why) {
          if (waited.yours) setText((t) => boxWith(waited.typed, t));
          setInfo({ ok: false, message: why });
        } else if (waited && m.offers) sendNow.current(waited.how, waited.afterTurn, waited.typed, false, waited.yours);
        else if (waited) {
          if (waited.yours) setText((t) => boxWith(waited.typed, t));
          setInfo({ ok: false, message: `Couldn't read the chat's commands, so ${commandName(waited.typed)} wasn't sent. Press Enter again to send it as it is` });
        }
      }
      else if (m.type === "replies") setUsual(m.replies);
      else if (m.type === "key") keyNow.current(m.key);
      else if (m.type === "draftChanged") draftNow.current(m);
      else if (m.type === "copied") copiedNow.current(m);
      else if (m.type === "bookmarks") marksTookNow.current(m);
      else if (m.type === "side") sideTookNow.current(m);
      else if (m.type === "agent") agentTookNow.current(m.answer);   // (the agent panel's subagent, as it changes)
      else if (m.type === "agentShow") agentOpenNow.current(m.agentId);   // (Open Its Chat on the dashboard, a card)
      else if (m.type === "goTo") reachMarkNow.current(m.key);   // (a bookmark in a copy of this chat, its message only here)
      else if (m.type === "findWords") findWordsNow.current({ words: m.words, key: m.key });   // (a chat Find a Chat found)
      // (what a made file shows, to the line that asked; a header ⋯ act's answer, to the menu: theirs come through the
      // view's channel too)
      else if (m.type === "made") madeTold(m);
      else if (m.type === "chatActDone") chatActTold(m.id, m.ok === true);
      else if (m.type === "suggest") {
        setSuggest(m.on);
        if (!m.on) setUsual(null);
      }
      else if (m.type === "startWith") {   // (a new chat's task: sent at once, as if you typed it)
        startNext.current = true;
        setText(m.text);
      }
      else if (m.type === "dictation") {
        setDictating(m.state);
        if (m.state === "recording") setRecordedAt(Date.now());
        if (m.offerModel) setOfferModel(m.engine || "whisper");
        if (m.offerSetup) setOfferSetup(m.setupMb || 612);
        if (m.text) {
          const said = m.text;
          const box = reply.current;
          const at = box ? box.selectionStart : Number.MAX_SAFE_INTEGER;
          setText((t) => {
            const i = Math.min(at, t.length);
            return t.slice(0, i) + (i > 0 && t.charAt(i - 1).trim() ? " " : "") + said + " " + t.slice(i);
          });
          box?.focus();
        }
        if (m.message) setInfo({ ok: !!m.ok, message: m.message }); // (set up, downloaded: not an error)
      }
      else if (m.type === "file") {
        cameTo(m.id, fileMention(m.path));
      }
      else if (m.type === "answering") {
        const said = answerText(m.ask, m.decision, m.note, m.answers);
        const now = itemsNow.current;
        if (said) setAnswersOut((was) => [...was, { id: m.id, text: said, answered: answerKind(m.ask), at: Date.now(), for: answerFor(now, m.ask),
                                                    known: now.filter((it) => it.answered).map((it) => String(it.key)), state: "sending", sentAt: 0 }]);
        keepMade(null);
        follow.current = true;
      }
      else if (m.type === "answered") {
        setAnswersOut((was) => (m.ok ? was.map((p) => (p.id === m.id ? { ...p, state: "sent" as const, sentAt: Date.now() } : p))
                                     : was.filter((p) => p.id !== m.id)));
      }
      else if (m.type === "conversation") {
        const a: Conversation = m.answer;
        setReopening(false);
        if (!a.ok) {
          setLoadError(a.message || "Can't read this chat");
          setLoadMissing(!!a.missing);
          setLoadClosed(a.reopen ? { name: a.name ?? "" } : null);
          setGoing("");   // (a read further back for a bookmark: it didn't)
          if (findReaching.current) {   // (nor Find a Chat's)
            findReaching.current = "";
            if (findTo.current?.asked && !findTo.current.reached) findToNewest();
          }
          earlierFrom.current = null;
          laterFrom.current = null;
        }
        else if (!a.unchanged) {
          if (a.items?.length && (!firstRead.current || (firstRead.current.at === Infinity && !a.past)))
            firstRead.current = { at: a.past ? Infinity : Math.max(...a.items.map((it) => it.at ?? 0)),
                                  last: firstRead.current?.last ?? lastReply(a.items)?.key ?? "" };
          const el = list.current;
          if (el) follow.current = atEnd(el); // (on another tab: as when you left)
          // (Show Earlier asked: what you read now stays where it is as this answer is drawn, the older part above it;
          // the answer that brings it, a first item other than the one at the click, ends the wait)
          if (earlierFrom.current !== null && el) {
            keepPlace.current = placeIn(el);
            if (keepPlace.current) follow.current = false;
            if (String(a.items?.[0]?.key ?? "") !== earlierFrom.current) earlierFrom.current = null;
          }
          // (Show Later asked, in the past view: the same, the newer part below it; what's above may be let go)
          if (laterFrom.current !== null && el) {
            keepPlace.current = placeIn(el);
            if (keepPlace.current) follow.current = false;
            if (String(a.items?.at(-1)?.key ?? "") !== laterFrom.current) laterFrom.current = null;
          }
          // (its page loaded anew: the first conversation drawn where it was, the row at its top back there, as Show
          // earlier keeps one; at its end, following it, as any page starts)
          if (keptTop.current !== undefined && a.items?.length) {
            const top = keptTop.current;
            keptTop.current = undefined;
            if (top) {
              keepPlace.current = top;
              keptRow.current = top.key;
              follow.current = false;
            }
          }
          setLoadError("");
          setLoadClosed(null);
          setTurn({ ended: a.ended ?? null, over: !!a.over, asks: a.asks ?? null, predicted: a.predicted ?? null });
          setSoFar({ context: a.context ?? null, turn: a.turn ?? null, shells: Array.isArray(a.shells) ? a.shells : [], asks: a.permissions ?? [] });
          setClaudeRecap(a.recap ?? null);
          if (a.options) setChatOptions(a.options);
          setAgentSaid((was) => agentSaidOf(was, a));
          // (an item the same as shown stays the object shown: its row draws nothing, ItemRow)
          setItems((was) => reuseItems(was, a.items ?? []));
          setMore(!!a.more);
          setPast(a.past ?? null);
          setLoaded(true);
          // (its bookmarks, a newer list than shown and none of yours on its way; a read further back
          // for one: go to it once it's drawn, or say where it is)
          const was = marksNow.current;
          if (typeof a.bookmarksV === "number" && adoptable(was.v, markBusy.current > 0, a.bookmarksV)
              && (a.bookmarksV > was.v || !sameMarks(was.list, a.bookmarks ?? [])))
            putMarks({ list: Array.isArray(a.bookmarks) ? a.bookmarks : [], v: a.bookmarksV });
          // (its side questions: a newer list than shown)
          if (newerSides(a.sides, a.sidesV, sidesNow.current.v)) putSides({ list: a.sides ?? [], v: a.sidesV ?? 0 });
          if (typeof a.reach === "string" && a.reach) reachedNow.current(a.reach, a.reached, a.reachError);
        }
      } else if (m.type === "review") {
        setReviewLoading(false);
        setReview(m.answer);
        setReviewError(m.error);
      } else if (m.type === "result") {
        if (m.kind.startsWith("tab:")) {
          showTabNow.current(m.kind.slice(4) as Tab);
          if (m.kind === "tab:review") setReviewAsked((n) => n + 1); // (compared again, also when it showed already)
          return;
        }
        if (m.kind === "draft") {
          setText(m.message);
          setAskHow(true);
          return;
        }
        if (m.kind === "agentRelay") {   // (the agent panel's words: gone to the main chat, the box empty; else why not)
          // (for the agent the panel shows now, by its id; another's, closed or switched from meanwhile: its kept words went
          // with it, nothing shown)
          // (what you typed in the box since stays in it)
          const out = typeof m.id === "number" ? relaysOut.current.get(m.id) : undefined;
          if (typeof m.id === "number") relaysOut.current.delete(m.id);
          if (!out) return;
          if (out.agentId !== agentIdNow.current) {
            const left = m.ok ? boxAfterSend(agentDrafts.current.get(out.agentId) ?? "", out.text) : "";
            if (left) agentDrafts.current.set(out.agentId, left);
            else if (m.ok) agentDrafts.current.delete(out.agentId);
            return;
          }
          // (waits: for its turn's end, said while they're what waits: agentRelayNote)
          setAgentRelay((was) => ({ sending: false, sent: m.ok ? { n: was.sent.n + 1, text: out.text } : was.sent,
                                    note: m.message || !m.ok ? { ok: !!m.ok, text: m.message || "That didn't go", ...(m.ok && m.how === "later" ? { waits: true } : {}) } : null }));
          return;
        }
        if (m.kind === "reopen") setReopening(false);   // (Reopen that couldn't: why, under the box)
        if (m.kind === "remoteControl") {
          // (on or off: its row says so at the next look; why not, under the box)
          setRcAsking(false);
          setInfo({ ok: !!m.ok, message: m.ok ? m.message || "" : `Remote Control: ${m.message || "that didn't work"}` });
          return;
        }
        if (m.kind === "stop") {
          // (stopped: the conversation says Interrupted, and its working line goes)
          if (!m.ok) {
            setStopping(false);
            setInfo({ ok: false, message: `Couldn't stop it: ${m.message || "that didn't work"}` });
          }
          return;
        }
        let words = ""; // (what the box keeps till it went, a message's or an answer's)
        if (m.kind === "answer") {
          setAnswering((n) => Math.max(0, n - 1));
          const said = answeredWith.current, note = noteWith.current;
          words = said;
          answeredWith.current = "";
          noteWith.current = "";
          // (answered: your reply leaves the box; another agent's note that didn't go, warn: the box keeps it, or has it
          // back, a chip's or the prompt's own note box's; the prompt's note box keeps its words till one went)
          setText((t) => boxAfterAnswer(t, said, note, { ok: !!m.ok, warn: !!m.warn }));
          setAnswered({ at: Date.now(), ok: !!m.ok });
        }
        if (m.kind === "send" && typeof m.id === "number") {
          // (one shown as you sent it: gone into the chat, it's shown as sent till the
          // conversation has it; else out of the conversation, and back in the box
          // unless it's in VS Code's input or on the clipboard)
          const id = m.id;
          const p = outgoingNow.current.find((x) => x.id === id);
          if (m.ok && m.went) setOutgoing((was) => was.map((x) => (x.id === id ? { ...x, state: "sent", sentAt: Date.now() } : x)));
          else {
            setOutgoing((was) => was.filter((x) => x.id !== id));
            if (p && (!m.ok || m.ask)) setText((t) => p.text + (t.trim() ? "\n" + t : ""));
          }
          if (m.ask) setAskHow(m.ask);
          // (maybe: said with its words, back in the box; no longer on its way, the conversation has it and there's nothing
          // to say. One this page didn't send, loaded anew since, is said for a moment)
          if (m.maybe && id <= sentCount.current) {
            if (p) mayHaveGone(p.text, m.message);
          }
          // (warn: it went, but the line says what's wrong: no permission hook for it, say; tell: it went, and the
          // line says how: a copy the tab follows now, a chat taken over from its Claude Code panel)
          else if (!m.ok || m.ask || !m.went || m.warn || m.tell) setInfo(m.message ? { ok: m.ok && !m.ask && !m.warn, message: m.message, warn: m.ok && !!m.warn && acpNow.current } : null);
          if (holdsSends.current === id) {   // (a copy or takeover on its way: the box sends again now)
            holdsSends.current = 0;
            sendingNow.current = false;
            setSending(false);
          }
          return;
        }
        const sent = keptTillSent.current;
        if (m.kind === "send" || m.kind === "later") {
          words = sent;
          sendingNow.current = false;
          setSending(false);
          keptTillSent.current = "";
        }
        if (m.kind === "send" && m.ask) {
          setAskHow(m.ask);
          return;
        }
        if (m.kind === "typein" && m.ok) {   // (in its terminal now: out of the box)
          const was = typedIn.current;
          setText((t) => (t.trim() === was ? "" : boxAfterSend(t, was)));
        }
        if (m.kind === "options" && m.ok) {
          const p = picking.current;
          setText((t) => (pickerOf(t) ? "" : boxAfterSend(t, p?.said ?? "")));   // (set: the /model you picked goes)
          if (p) setChatOptions((was) => withPick(was, p.kind, p.value, m.how ?? ""));   // (marked at once: what it uses now)
        }
        if (m.kind === "options") picking.current = null;
        if (m.kind === "options" && typeof m.id === "number")   // (another agent's answer to a pick of its settings)
          setOptionsPicked((picks) => picksAnswered(picks, m.id!, m.ok, saidOptions.current));
        if ((m.kind === "send" || m.kind === "later") && m.ok) {
          setText((t) => boxAfterSend(t, sent));   // (what went leaves the box; what you typed meanwhile, as it said Sending…, stays)
          setAskHow(false);
        }
        if (m.kind === "commit") setCommitting(false);
        if (m.kind === "commit" && m.ok) {
          setCommitOpen(false);
          setCommitEdited(false);
        }
        if (m.maybe && words.trim()) mayHaveGone(words, m.message);
        else setInfo(m.message ? { ok: m.ok && !(m.kind === "answer" && m.warn), message: m.message, warn: m.ok && m.kind === "answer" && !!m.warn && acpNow.current } : null);
      }
    };
    const unlisten = channel.listen(onMessage);
    post({ type: "ready" });
    // (in the side bar's view VS Code doesn't say which view has the focus: the page does, for its keys; the window's
    // focus is the chat page's, a tile's is the focus coming into its root or going out of it)
    const focused = () => post({ type: "focus", on: true });
    const blurred = () => post({ type: "focus", on: false });
    if (place === "page") {
      window.addEventListener("focus", focused);
      window.addEventListener("blur", blurred);
      if (document.hasFocus()) focused();
      return () => {
        unlisten();
        window.removeEventListener("focus", focused);
        window.removeEventListener("blur", blurred);
      };
    }
    const el = root.current;
    const outside = (e: FocusEvent) => !el?.contains(e.relatedTarget as Node | null);
    const focusIn = (e: FocusEvent) => { if (outside(e)) focused(); };
    const focusOut = (e: FocusEvent) => { if (outside(e)) blurred(); };
    el?.addEventListener("focusin", focusIn);
    el?.addEventListener("focusout", focusOut);
    if (document.hasFocus() && !!el?.contains(document.activeElement)) focused();
    return () => {
      unlisten();
      el?.removeEventListener("focusin", focusIn);
      el?.removeEventListener("focusout", focusOut);
    };
  }, []);

  useEffect(() => {
    if (!info) return;
    const t = setTimeout(() => setInfo(null), Math.max(12000, info.message.length * 100)); // (as long as it takes to read)
    return () => clearTimeout(t);
  }, [info]);
  // (of: the one these are of; box: as its words were put in it; known: put back before the conversation was read, what
  // it shows then)
  const mayAs = useRef<{ of: MayHaveGone; box: string; known?: string[] } | null>(null);
  useEffect(() => {
    if (!may) return;
    if (mayAs.current?.of !== may) {
      if (!text.includes(may.text.trim())) {   // (a chip's words, or taken out of the box meanwhile: said for a moment)
        setMay(null);
        setInfo({ ok: false, message: may.message });
        return;
      }
      mayAs.current = { of: may, box: text, known: may.known };
    }
    const as = mayAs.current;
    if (loaded) as.known ??= lastKeys(items);
    const now = mayAfter(items, { ...may, known: as.known }, as.box, text);
    if (now === "there") setText((t) => (t === as.box ? "" : t));   // (words typed since it was drawn stay)
    if (now) setMay(null);
  }, [may, text, items, loaded]);

  // One draft (the app's: a chat in its own window and in a tile of the chat area at once): what's in the box goes to
  // its other place, 150 ms after the last change, at once when it's emptied (sent, cleared); what comes from there is
  // put in the box as it is, its caret, selection and scroll left where they were (and not said back). VS Code's tab is
  // its only place: nothing goes
  const draftSaid = useRef<Draft>({ text }); // (the box as its other place has it, as far as this view knows)
  // (a command that waits for the chat's commands is out of the box, but still yours to send: in the draft till it went)
  const draft = reading?.yours ? boxWith(reading.typed, text) : text;
  const keepBox = useRef<{ start: number; end: number; top: number } | null>(null);
  useEffect(() => {
    const gone = draft ? may : null;
    if (shell !== "app" || (draft === draftSaid.current.text && gone === (draftSaid.current.may ?? null))) return undefined;
    const say = () => {
      draftSaid.current = { text: draft, ...(gone && { may: gone }) };
      post({ type: "draftChanged", ...draftSaid.current });
    };
    if (!draft) {
      say();
      return undefined;
    }
    const t = window.setTimeout(say, 150);
    return () => window.clearTimeout(t);
  }, [draft, may]);
  // Where the page is (VS Code's: its channel keeps it, for a page loaded anew), 150 ms after the box, the tab or the list's
  // scroll last changed: its box, its tab (Chat or Steps; the Review tab: Chat), the row at the list's top (none at its
  // end, or on the Review tab: where it was on Chat or Steps last)
  const keepTimer = useRef(0);
  const keptNow = useRef({ text: draft, may, tab, top: kept?.top ?? null });
  keptNow.current = { ...keptNow.current, text: draft, may, tab };
  const keepSoon = () => {
    if (!channel.keep || place !== "page") return;
    window.clearTimeout(keepTimer.current);
    keepTimer.current = window.setTimeout(() => {
      const now = keptNow.current;
      const el = list.current;
      if (el && now.tab !== "review" && keptTop.current === undefined) now.top = follow.current ? null : placeIn(el);
      channel.keep?.({ draft: now.text, ...(now.may && { may: now.may }), tab: now.tab === "steps" ? "steps" : "chat", top: now.top });
    }, 150);
  };
  useEffect(() => keepSoon(), [draft, may, tab]);
  useEffect(() => () => window.clearTimeout(keepTimer.current), []);
  const draftNow = useRef((_given: Draft) => {});
  draftNow.current = (given) => {
    if (typeof given.text !== "string") return;
    draftSaid.current = given;
    setMay(given.may ?? null);
    if (given.text === draft) return;
    setReading(null);   // (changed in its other place: a command that waits here is yours again there)
    const box = reply.current;
    keepBox.current = box ? { start: box.selectionStart, end: box.selectionEnd, top: box.scrollTop } : null;
    setText(given.text);
  };
  useLayoutEffect(() => {
    const box = reply.current, kept = keepBox.current;
    keepBox.current = null;
    if (!box || !kept) return;
    const at = (n: number) => Math.min(n, box.value.length);
    box.setSelectionRange(at(kept.start), at(kept.end));
    box.scrollTop = kept.top;
  }, [text]);

  useEffect(() => {
    if (!shown) return undefined;
    const now = new Date();
    if (new Date(today).toDateString() !== now.toDateString()) {
      setToday(now.getTime());
      return undefined;
    }
    const t = setTimeout(() => setToday(Date.now()),
                         new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 1000);
    return () => clearTimeout(t);
  }, [shown, today]);

  // Stop's "Stopping…": till its turn ends (or another chat shows), else back in 15 s. Another agent's: also as its state
  // changes or what it asks goes (its prompt's Stop is pressed while it waits, when it has no working Stop)
  const stopCan = acp ? agentStopOf(chat, who).can : stopOf(chat).can;
  useEffect(() => {
    if (!stopCan) setStopping(false);
  }, [stopCan, chat?.chatId]);
  const agentNow = acp ? `${chat?.state}|${chat?.atWork}|${chat?.permission ? askKeyOf(chat.permission) : ""}` : "";
  useEffect(() => {
    if (agentNow) setStopping(false);
  }, [agentNow]);
  useEffect(() => {
    if (!stopping) return;
    const t = setTimeout(() => setStopping(false), 15000);
    return () => clearTimeout(t);
  }, [stopping]);

  useEffect(() => {
    if (review && !commitEdited) setCommitText(review.message || "");
  }, [review]);

  // The review: compared when its tab shows (once, however it was opened),
  // and again after a new edit while it shows. (The chat's first news says
  // when it was last edited: no news, the comparison asked for is on its way.)
  const askReview = () => {
    setReviewLoading(true);
    post({ type: "review" });
  };
  useEffect(() => {
    if (tab === "review") askReview();
  }, [tab, reviewAsked]);
  const editedAt = chat ? chat.review?.editedAt ?? 0 : null;
  const lastEdit = useRef(editedAt);
  useEffect(() => {
    const was = lastEdit.current;
    lastEdit.current = editedAt;
    if (tab === "review" && was !== null && editedAt !== was) askReview();
  }, [editedAt]);

  useLayoutEffect(() => {
    const el = list.current;
    if (el && toMade()) measure(el);
    else if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [items, outgoing, chat?.activity]);
  // Whether the list is at its end (follow), as it stands: as you scroll, and as something you unfolded makes it longer
  // under what you read (no scroll says so: it would be gone to the end with the next step). Left the end: what's there
  // now is what you saw; back at it, nothing is new
  const measure = (el: HTMLElement) => {
    follow.current = atEnd(el);
    const m = madeAt.current;
    if (m && follow.current) m.seen = keysNow();   // (a file kept in view: the list leaves its end with the reply that comes, which isn't seen yet)
    if (follow.current !== !!seenNow.current) return;
    seenNow.current = follow.current ? null : m?.seen ?? keysNow();
    setSeen(seenNow.current);
  };
  const keysNow = (): ReadonlySet<string> => new Set(shownNow.current.map((it) => String(it.key)));
  // The list made shorter (a prompt to answer under it, the queued reply,
  // what the reply box offers) or taller: still at its end if it was
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    listTall.current = el.clientHeight;
    const watch = new ResizeObserver(() => {
      listTall.current = el.clientHeight;
      if (!toMade() && follow.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [conversation, card]);
  // Back on the Chat or Steps tab (its list is made again), or from one to
  // the other: at its end, following it, if it was when you left, else on the
  // message that was at its top (Steps has tool calls between them, so the
  // same place in pixels is another part of the chat), else where you were
  // (row: the one at its top, for this tab again; message: that one if both tabs have it, else the next one both have,
  // for the other; kept while Review shows, which has no list)
  const listTop = useRef(0);
  const leftAt = useRef<{ tab: Tab; row: { key: string; at: number } | null; message: { key: string; at: number } | null } | null>(null);
  const showTab = (t: Tab) => {
    const el = list.current;
    if (el) {
      const row = placeIn(el), both = new Set(shownItems.filter((it) => rowShown(it, false, answeringFor)).map((it) => String(it.key)));
      let message = row && both.has(row.key) ? row : null, below = false;
      for (const m of message || !row ? [] : [...el.children] as HTMLElement[]) {
        if (m.dataset.key === row!.key) below = true;
        else if (m.dataset.key !== undefined && both.has(m.dataset.key)) {   // (none further down: the last one above)
          message = { key: m.dataset.key, at: 0 };
          if (below) break;
        }
      }
      leftAt.current = { tab, row, message };
    }
    keepMade(null);
    setTab(t);
    if (scope.width() < SIDE_WIDE) {   // (side questions or an agent's chat over the chat: the tab you went to shows)
      setSideOpen(false);
      closeAgent(false);
    }
  };
  const showTabNow = useRef(showTab);   // (the message handler's: this render's)
  showTabNow.current = showTab;
  useLayoutEffect(() => {
    const el = list.current;
    if (!conversation || !el) return;
    const left = leftAt.current;
    const was = left && (left.tab === tab ? left.row : left.message);
    const it = was && !follow.current ? ([...el.children] as HTMLElement[]).find((m) => m.dataset.key === was.key) : undefined;
    el.scrollTop = follow.current ? el.scrollHeight
      : it && was ? el.scrollTop + it.getBoundingClientRect().top - el.getBoundingClientRect().top - was.at
      : listTop.current;
  }, [tab, card]);
  // (a tile shown as its card has no list: back in full, at its end if it was, else where you were)
  useLayoutEffect(() => {
    if (card) leftAt.current = null;
  }, [card]);
  // Full and card draw their own box (its place differs): the caret and the selection go into the new one, and the
  // keyboard too where the old one had it (read from the old box as the form changes, before it goes; its own undo
  // history doesn't go with it)
  const formWas = useRef(card);
  const caret = useRef<{ start: number; end: number; focused: boolean } | null>(null);
  if (formWas.current !== card) {
    formWas.current = card;
    const box = reply.current;
    caret.current = box ? { start: box.selectionStart, end: box.selectionEnd, focused: document.activeElement === box } : null;
  }
  useLayoutEffect(() => {
    const was = caret.current, box = reply.current;
    caret.current = null;
    if (!was || !box) return;
    box.setSelectionRange(Math.min(was.start, box.value.length), Math.min(was.end, box.value.length));
    if (was.focused) box.focus();
  }, [card]);

  // Your message, at once where it goes to the chat itself (typed in, or on in
  // the background): in the conversation as being sent, the box empty for the
  // next one (the extension sends each in turn). A copy, one for VS Code's
  // input, Enter for a terminal that takes no text: the box keeps it till then.
  // (given: a chip's words, sent as if you typed them; yours: words of the box's own, out of it since Enter was pressed:
  // back in it, before what you typed since, if they can't go)
  const send = (how: SendHow, afterTurn: boolean, given?: string, now = false, yours = false) => {
    const typed = given ?? text;
    const said = typed.trim();
    if (given === undefined && saving > 0) {   // (a picture or file of it is on its way: once it's in)
      setGoes({ text, how, afterTurn, now, asked: answersNow.current });
      return;
    }
    if (given === undefined && offer.length) {
      setInfo({ ok: false, message: `Copy the picture${offer.length > 1 ? "s" : ""} to ${hostLabel(chat?.host ?? "")}, or cancel ${offer.length > 1 ? "them" : "it"}, then send` });
      return;
    }
    if (!said) {
      if (how === "enter" && !afterTurn && given === undefined) releaseLast();   // (Enter again in the empty box: the message waiting goes now)
      return;
    }
    if (chipsSeen.current.length) {   // (backing off: chips showed this turn, and you sent none of them)
      const next = chipsAfterSend(ignored.current, chipsSeen.current, said, Date.now());
      ignored.current = next.ignored;
      chipsSeen.current = [];
      if (next.restUntil) setRestUntil(next.restUntil);
    }
    sentAt.current = Date.now();
    if (pastNow.current) toEnd();   // (in the past view: back to the newest, where your message shows)
    setNewSince((was) => newSinceAfterSend(was, said));   // (you've read on: the line goes; not for its Recap)
    askUsual();
    // (a background chat that asks you something: your words answer it, as in its own prompt; never stopped for it)
    if (asks && !afterTurn && how !== "copy") {
      if (answering) return;
      setMay(null);
      answeredWith.current = typed;
      if (asks === "question") answer("answer", "", { [chat!.permission!.questions![0].question]: [said] });
      else answer(asks === "plan" ? "keep" : "deny", said);
      return;
    }
    // A command: as its kind says on this chat (commandRun, Plasma's the same)
    const known = offersNow.current;
    if (readingNow.current) {   // (a command waits for them already: it goes first, this stays where it is)
      setInfo({ ok: false, message: `${commandName(readingNow.current.typed)} goes first, once the chat's commands are read` });
      return;
    }
    if (/^\/\S/.test(said) && !known && !offersFailed.current) {
      setReading({ typed, how, afterTurn, yours: given === undefined, asked: answersNow.current });
      if (given === undefined) {
        setText("");
        setCursor(0);
        historyAt.current = -1;
      }
      offersAt.current = 0;
      askOffers();
      return;
    }
    // (words from elsewhere that the box keeps till they went: in it, before what's there)
    const inBox = () => {
      if (given !== undefined) setText((t) => (t === given ? t : boxWith(given, t)));
    };
    const ran = commandRun(said, known, chat);
    if (ran?.run === "off") {
      if (yours) inBox();
      setInfo({ ok: false, message: ran.why });
      return;
    }
    if (ran?.run === "page") {
      if (given === undefined) setText("");
      post({ type: "openPermissions" });
      return;
    }
    if (ran?.run === "picker") {   // (/model, /effort: for this chat alone; with no name, its list)
      const p = pickerOf(said);
      if (!p) return;
      if (!p.value && given !== undefined && text.trim()) {   // (its list opens on what's in the box: something else, typed since)
        setInfo({ ok: false, message: `Type /${p.kind} in an empty box to choose from its list` });
        return;
      }
      if (!p.value) {
        setDismissed("");
        putText(`/${p.kind} `);
        return;
      }
      setInfo({ ok: true, message: `${pickLabel(p.kind, p.value)} for this chat…` });
      if (yours) inBox();
      picking.current = { kind: p.kind, value: p.value, said };
      post({ type: "setOptions", [p.kind]: p.value === "default" ? "" : p.value });
      return;
    }
    if (ran?.run === "terminal") {
      inBox();   // (the box keeps it till it's in its terminal)
      typedIn.current = said;
      post({ type: "typeIn", text: said });
      return;
    }
    const route = chat?.route;
    const shows = !afterTurn && how !== "copy" && (how === "background" || how === "takeover" || route === "background" || route === "tmux" || route === "vscodeTerminal");
    if (!shows) {
      if (sendingNow.current) return;
      sendingNow.current = true;
      setSending(true);
      inBox();   // (kept in the box till it went, as typed words are)
      setMay(null);
      keptTillSent.current = typed;
      post({ type: "send", text: typed, how, afterTurn });
      return;
    }
    // (Claude at work: it waits a moment, queued, to be taken back, as ↑ does in Claude's terminal; another agent takes
    // nothing during its turn: its own line says it's sent when the turn ends, with Cancel)
    const holds = !acp && !!chat?.atWork && !now;
    // (one open in VS Code's Claude panel, a copy or takeover on its way: nothing else is sent till it went, as the
    // next would go to the chat it was, not the copy the tab follows then, and Enter would take the panel over)
    const swaps = !holds && route === "vscode" && (how === "background" || how === "takeover");
    if (swaps && sendingNow.current) return;
    setAway(null);
    const id = ++sentCount.current;
    if (swaps) {
      holdsSends.current = id;
      sendingNow.current = true;
      setSending(true);
    }
    setOutgoing((was) => [...was, { id, text: said, at: Date.now(), state: holds ? "held" : "sending", sentAt: 0,
                                    known: items.filter((it) => it.kind === "you").map((it) => String(it.key)),
                                    ...(holds ? { until: Date.now() + HOLD_MS, how } : {}) }]);
    if (given === undefined) {   // (a chip's words, or ones out of the box already: what's in it since stays)
      setText("");
      setCursor(0);
      historyAt.current = -1;
    }
    setAskHow(false);
    keepMade(null);
    follow.current = true;
    if (holds) {
      setNow(Date.now());
      post({ type: "hold", id, text: said, how }); // (the extension sends it if the tab closes first)
    } else post({ type: "send", text: typed, how, afterTurn, id });
  };
  const sendNow = useRef(send);   // (the message handler's: this render's)
  sendNow.current = send;
  useEffect(() => {
    if (!goes || (saving > 0 && goes.text === text)) return;
    setGoes(null);
    if (goes.text !== text) return;   // (the box changed since: Enter again)
    const why = answersElse(goes.asked);
    if (why) setInfo({ ok: false, message: why });
    else send(goes.how, goes.afterTurn, undefined, goes.now);
  }, [goes, saving, text]);
  useEffect(() => {
    if (startNext.current && text.trim() && chat) {
      startNext.current = false;
      send("auto", false);
    }
  }, [text, chat]);
  // Held: it goes to Claude when its moment is up, or at once with Send Now (or
  // Enter again in the empty box); Edit (or ↑ in an empty box) takes it back into the box, Cancel drops it
  const [now, setNow] = useState(0);
  // A picture of yours, big (its thumbnail clicked): over the tab, till a click, × or Esc
  const [big, setBig] = useState<{ path: string; src: string } | null>(null);
  const release = (id: number) => {
    const p = outgoingNow.current.find((x) => x.id === id && x.state === "held");
    if (!p) return;
    outgoingNow.current = outgoingNow.current.map((x) => (x === p ? { ...x, state: "sending" as const } : x));
    setOutgoing(outgoingNow.current);
    post({ type: "send", text: p.text, how: p.how ?? "auto", afterTurn: false, id });
  };
  // Enter or Ctrl+Enter in an empty box: the newest one held goes now
  const releaseLast = () => {
    const last = outgoingNow.current.filter((x) => x.state === "held").at(-1);
    if (last) release(last.id);
  };
  // Stop and Send, on another agent's chat (it takes nothing during its turn): its turn stopped, and the message waiting
  // sent as it ends, all in its host (pane.ts stopAndSend); Ctrl+Enter in an empty box. stopSent: the words it was
  // pressed for ("Stopping…" till they went, or came back to the box)
  const stopSent = useRef("");
  const canStopAndSend = acp && !!chat?.queued && (!!chat.permission || agentStopOf(chat, who).can);
  const stopAndSend = () => {
    if (!canStopAndSend || stopping) return;
    stopSent.current = chat!.queued!.prompt;
    setStopping(true);
    post({ type: "stopAndSend", prompt: stopSent.current });
  };
  useEffect(() => {
    if (stopSent.current && chat?.queued?.prompt !== stopSent.current) {
      stopSent.current = "";
      setStopping(false);
    }
  }, [chat?.queued?.prompt]);
  const takeBack = (id: number, edit: boolean): boolean => {
    const p = outgoingNow.current.find((x) => x.id === id && x.state === "held");
    if (!p) return false;
    outgoingNow.current = outgoingNow.current.filter((x) => x !== p);
    setOutgoing(outgoingNow.current);
    post({ type: "unhold", id });
    if (edit) setText((t) => p.text + (t.trim() ? "\n" + t : ""));
    reply.current?.focus();
    return true;
  };
  const held = outgoing.some((p) => p.state === "held");
  useEffect(() => {
    if (!held) return undefined;
    const tick = setInterval(() => {
      const t = Date.now();
      setNow(t);
      for (const p of outgoingNow.current) if (p.state === "held" && (p.until ?? 0) <= t) release(p.id);
    }, 250);
    return () => clearInterval(tick);
  }, [held]);
  // Copy (a message's, or Ctrl+Shift+C: Claude's last reply): all of it, through the extension (a
  // reply shown cut is read whole first); Copied is said once it's on the clipboard, on the message
  // (copiedKey) or, from the key, under the conversation
  const copyId = useRef(0);
  const copying = useRef(new Map<number, { key: string; hover: boolean }>());
  const [copiedKey, setCopiedKey] = useState("");
  useEffect(() => {
    if (!copiedKey) return undefined;
    const t = setTimeout(() => setCopiedKey(""), 1500);
    return () => clearTimeout(t);
  }, [copiedKey]);
  const copyItem = (it: PaneItem, hover: boolean) => {
    const said = copyText(it);
    if (!said) return;
    const id = ++copyId.current;
    copying.current.set(id, { key: String(it.key), hover });
    post({ type: "copyItem", id, key: String(it.key), text: said });
  };
  const copiedNow = useRef((m: { id: number; ok: boolean; message: string }) => {
    const c = copying.current.get(m.id);
    copying.current.delete(m.id);
    if (!m.ok) setInfo({ ok: false, message: m.message });
    else if (c?.hover) setCopiedKey(c.key);
    else if (c) setInfo({ ok: true, message: `Copied ${whoNow.current}'s last reply` });
  });

  // A bookmark on or off: shown at once (its ribbon, the hover bar, the count and the list), then
  // written. Full: it says so and nothing changes
  const changeMark = (entry: Bookmark, on: boolean) => {
    if (!chat || chat.fresh) return;
    const was = marksNow.current;
    const next = on ? withBookmark(was.list, entry) : withoutBookmark(was.list, entry.key);
    if (!next) {
      setInfo({ ok: false, message: `A chat keeps up to ${BOOKMARKS_MAX} bookmarks: remove one first` });
      return;
    }
    putMarks({ list: next, v: was.v });
    const id = ++markId.current;
    markOps.current.set(id, { key: entry.key, on, entry });
    markBusy.current += 1;
    post({ type: "bookmark", id, key: entry.key, on, kind: entry.kind, at: entry.at, text: entry.text });
  };
  const toggleMark = (it: PaneItem | null | undefined) => {
    if (!it || !canBookmark(it)) return;
    const had = marksNow.current.list.find((m) => m.key === it.key);
    changeMark(had ?? entryOf(it, Date.now()), !had);
  };
  // A write's answer: one that failed is undone (the line says why); the last one's list is taken
  const marksTookNow = useRef((m: Extract<PaneHostMessage, { type: "bookmarks" }>) => {
    markBusy.current = Math.max(0, markBusy.current - 1);
    const op = markOps.current.get(m.id);
    markOps.current.delete(m.id);
    const was = marksNow.current;
    if (!m.ok) {
      if (op && m.chatId === chatIdNow.current)
        putMarks({ list: op.on ? withoutBookmark(was.list, op.key) : withBookmark(was.list, op.entry) ?? was.list, v: was.v });
      setInfo({ ok: false, message: `Couldn't keep the bookmark: ${m.message || "that didn't work"}` });
    } else if (markBusy.current === 0 && m.chatId === chatIdNow.current && adoptable(was.v, false, m.bookmarksV))
      putMarks({ list: Array.isArray(m.bookmarks) ? m.bookmarks : [], v: m.bookmarksV });
  });
  // Ctrl+D's message: the one under the pointer; else, at the end, Claude's last reply; else the first
  // that reaches below the top of what you read
  const markTarget = (): PaneItem | null => {
    const el = list.current;
    if (!el) return null;
    const byKey = (key: string | undefined) => (key ? shownNow.current.find((it) => String(it.key) === key) ?? null : null);
    const pointed = el.querySelector<HTMLElement>(":scope > .pane-you[data-key]:hover, :scope > .pane-claude[data-key]:not(.pane-asked):not(.pane-thinking):hover");
    const under = pointed ? byKey(pointed.dataset.key) : el.querySelector(":scope > .pane-hoverbar-at:hover") ? byKey(hoverKey.current) : null;
    if (under && canBookmark(under)) return under;
    if (follow.current) {
      const last = lastReply(itemsNow.current);
      if (last && canBookmark(last)) return last;
    }
    const top = el.scrollTop + 4;
    for (const row of el.querySelectorAll<HTMLElement>(":scope > .pane-you[data-key], :scope > .pane-claude[data-key]:not(.pane-asked):not(.pane-thinking)")) {
      if (row.offsetTop + row.offsetHeight <= top) continue;
      const it = byKey(row.dataset.key);
      if (it && canBookmark(it)) return it;
    }
    return null;
  };
  // Going to one: at the list's top as Ctrl+↑ puts your message, framed a moment (a flash that fades
  // out over 900 ms, without its fade with reduced motion: an animation, so drawing the list again
  // can't cut it short); one not drawn yet is gone to once it is
  const flashing = useRef<Animation | null>(null);
  const focusColor = useRef("");
  const toRow = (el: HTMLElement, row: HTMLElement) => {
    // (New since …'s line just above it: in view too, Since you last looked's click)
    const above = row.previousElementSibling;
    const top = above instanceof HTMLElement && above.classList.contains("pane-new-since") ? above : row;
    // (only where it isn't there: setting it stops a scroll of yours that has just begun)
    const at = Math.max(0, top.offsetTop - 8);
    if (Math.abs(Math.min(at, el.scrollHeight - el.clientHeight) - el.scrollTop) >= 1) el.scrollTop = at;
  };
  const goToRow = (el: HTMLElement, row: HTMLElement, key: string) => {
    follow.current = false;
    keepMade(null);
    toRow(el, row);
    setCurrent(key);
    if (typeof row.animate !== "function") return;
    if (!focusColor.current)
      focusColor.current = getComputedStyle(document.documentElement).getPropertyValue("--vscode-focusBorder").trim() || "#007fd4";
    flashing.current?.cancel();
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    flashing.current = row.animate([{ boxShadow: `inset 0 0 0 2px ${focusColor.current}` }, { boxShadow: "inset 0 0 0 2px transparent" }],
                                   { duration: 900, easing: still ? "steps(1, end)" : "ease-out" });
  };
  const goToMark = (key: string, close = false) => {
    const el = list.current;
    const row = el ? firstRows(el).get(key) : undefined;
    if (!el || !row) return setPendingJump({ key, close });
    goToRow(el, row, key);
    if (close) closeMarks();
  };
  // A file's path in a reply, clicked (NamedFiles): its line unfolded and at the list's top, as far up as the list goes
  // yet, and kept there as what it shows comes, as replies do and as the list gets shorter (toMade), till you scroll the
  // list, with whatever (madeLeft: it isn't where it was put), fold the line or go elsewhere; a PDF opened, in VS Code. The
  // browser moves the list by itself only where it got too short for its place: it keeps nothing else in place meanwhile
  // (overflow-anchor: what's under a line that grew)
  const madeAt = useRef<{ key: string; fold: string; top: number; seen: ReadonlySet<string> } | null>(null);
  const keepMade = (m: typeof madeAt.current) => {
    if (list.current && !m !== !madeAt.current) list.current.style.overflowAnchor = m ? "none" : "";
    madeAt.current = m;
  };
  const madeLeft = (el: HTMLElement): boolean => {
    const moved = madeAt.current ? el.scrollTop - madeAt.current.top : 0;
    return moved > 1 || (moved < -1 && el.scrollTop < el.scrollHeight - el.clientHeight - 1);
  };
  const toMade = (): boolean => {
    const el = list.current, m = madeAt.current;
    if (!el || !m) return false;
    const row = madeLeft(el) ? null : el.querySelector<HTMLElement>(`[data-key="${CSS.escape(m.key)}"]`);
    if (!row) {
      keepMade(null);
      measure(el);
      return false;
    }
    toRow(el, row);
    m.top = el.scrollTop;
    return true;
  };
  useLayoutEffect(() => { toMade(); }, [scale]);
  // (a line only its name opens: the name folds it too, and it's gone again)
  const foldsMade = (it: PaneItem) => !!open[foldKey(it)] && !chatItems.includes(it);
  const showMade = (it: PaneItem) => {
    if (opensAtOnce(it.made!, chat?.host ?? "")) return openMade(post, it.made!);
    const key = String(it.key), fold = foldKey(it);
    if (foldsMade(it)) return setOpen((was) => ({ ...was, [fold]: false }));
    setOpen((was) => (was[fold] ? was : { ...was, [fold]: true }));
    goToMark(key);
    keepMade({ key, fold, top: list.current?.scrollTop ?? 0, seen: keysNow() });
  };
  // A chat Find a Chat found (findWords): the words for the find bar, and the message to go to (key; reached: read back
  // to it, or that failed; mores: Show Earlier read for a prompt of yours further back), till it's gone to, or the bar
  // closed or on other words
  const findTo = useRef<(ChatFind & { asked?: boolean; reached?: boolean; mores?: number }) | null>(null);
  const [findToAgain, setFindToAgain] = useState(0);
  const findReachTimer = useRef(0);
  // (the key its read back is for, till its answer: an answer the bar no longer waits for goes nowhere, as no bookmark's)
  const findReaching = useRef("");
  // (not gone to: the bar closed, on other words, or a bookmark gone to since; an answer of its read back on its way
  // then goes nowhere, findReaching)
  const dropFindTo = () => {
    findTo.current = null;
    window.clearTimeout(findReachTimer.current);
  };
  // (its message not gone to: the newest match instead)
  const findToNewest = () => {
    const f = findTo.current;
    window.clearTimeout(findReachTimer.current);
    if (!f) return;
    findTo.current = { words: f.words, mores: FIND_MORES };
    setFindToAgain((n) => n + 1);
  };
  // One further back than what's shown: the chat read back far enough (pane.py --reach), then gone to
  const closeAfterReach = useRef("");
  const reachMark = (key: string, close = false) => {
    dropFindTo();   // (Find a Chat's message: you go to the bookmark instead; to the same one, its answer is the bookmark's)
    if (findReaching.current === key) findReaching.current = "";
    setGoing(key);
    closeAfterReach.current = close ? key : "";
    post({ type: "reach", key });
  };
  const reachMarkNow = useRef((_key: string) => {});
  reachMarkNow.current = (key) => reachMark(key);
  // (a bookmark whose message this chat hasn't: in the chat it's a copy of, where it came along from one)
  const goneMark = (m?: Bookmark) => {
    if (m?.from) post({ type: "openOriginal", chat: m.from, key: m.key });
    else setInfo({ ok: false, message: "That message isn't in the chat anymore" });
  };
  const reachedNow = useRef((_key: string, _reached: Conversation["reached"], _error?: string) => {});
  reachedNow.current = (key, reached, error) => {
    setGoing((g) => (g === key ? "" : g));
    if (findReaching.current === key) {   // (Find a Chat's message: gone to once found there; not read, the newest match)
      findReaching.current = "";
      const f = findTo.current;
      if (f?.key !== key || !f.asked) return;   // (not waited for any more: dropFindTo)
      if (reached !== "here") return findToNewest();
      window.clearTimeout(findReachTimer.current);
      findTo.current = { ...f, reached: true };
      setFindToAgain((n) => n + 1);
      return;
    }
    if (reached === "here") setPendingJump({ key, close: closeAfterReach.current === key });
    else if (reached === "gone") {
      setSettled((was) => ({ ...was, [key]: reached }));
      goneMark(marksNow.current.list.find((m) => m.key === key));
    } else setInfo({ ok: false, message: error ? `Couldn't go there: ${error}` : "Couldn't go there" });
    if (closeAfterReach.current === key) closeAfterReach.current = "";
  };
  const closeMarks = () => {
    setMarksOn(false);
    reply.current?.focus();
  };
  // Alt+↑ / Alt+↓: the bookmark before / after what you read (bookmarks.mjs step: from the rows'
  // tops); past the last, the end; up past the first, the newest one further back, read then
  const stepMark = (back: boolean) => {
    const el = list.current;
    const all = marksNow.current.list;
    if (!el || !all.length) return;
    const rows = firstRows(el);
    const loadedKeys = new Set(shownNow.current.map((it) => String(it.key)));
    const states: Record<string, BookmarkState> = {};
    const tops: Record<string, number> = {};
    for (const m of all) {
      states[m.key] = stateOf(m, loadedKeys, more || !!past, false, settled);
      const row = states[m.key] === "here" ? rows.get(m.key) : undefined;
      if (row) tops[m.key] = row.offsetTop - 8;
    }
    const r = bookmarkStep(all, states, tops, el.scrollTop, back);
    if (!r) return;
    if ("key" in r) goToMark(r.key);
    else if ("reach" in r) reachMark(r.reach);
    else toEnd();
  };
  // A click in the list (BookmarkList): here, it's gone to; elsewhere (further back, or past the past
  // view's end), read for, then gone to, however far back (the past view around it); gone, it says so.
  // The list closes after a jump unless it's beside the chat or the chat is wide enough (stays), and
  // your reply box has the focus
  const goFromList = (m: Bookmark, state: BookmarkState, stays: boolean) => {
    if (state === "here") goToMark(m.key, !stays);
    else if (state === "gone") goneMark(m);
    else if (markGoing !== m.key) reachMark(m.key, !stays);
  };

  // The ? list of Talpy Chat's keys; Alt+Y / Alt+A / Alt+N for what it asks (AskBox does it, as a click)
  const [help, setHelp] = useState(false);
  // (ask: the prompt the key was pressed for: only that one takes it, AskBox)
  const [askKey, setAskKey] = useState<{ key: "allow" | "always" | "deny" | "enter" | "escape"; at: number; ask: string } | null>(null);
  // (what came of the last answer: the prompt's note box keeps its words till one went)
  const [answered, setAnswered] = useState<{ at: number; ok: boolean } | null>(null);
  const [ghostOff, setGhostOff] = useState<string | null>(null);   // (Esc on the grey completion: none for that text)

  // (to the prompt shown now: if the chat asks something else by then, it isn't answered)
  const answer = (decision: Decision, note: string, answers?: Answers) => {
    setAnswering((n) => n + 1);
    noteWith.current = note.trim();
    post({ type: "answer", decision, note, answers, shown: shownAsk(chat?.permission) });
  };

  const panel = askHow === "panel" && chat?.route === "background";   // (still not open: one open now goes the way it takes a message)
  const terminal = chat?.route === "terminal" || askHow === true || panel;
  // (open in VS Code's Claude panel, which takes no text from outside: Take Over Here (Send, Enter, Send when this turn
  // ends) stops Claude there, as its Stop button does, and the chat itself goes on here, in the background; Continue
  // as a copy has Claude go on with a copy here, the panel keeping the original; Copy and Open Its Panel pastes there)
  const inPanel = chat?.route === "vscode";
  const goesOn = terminal || inPanel;   // (its Send goes on in the background, as for a terminal that takes no text)
  const goesHow: SendHow = inPanel ? "takeover" : "background";
  // (what Enter sends with, and a suggested reply: one open in the panel is taken over, once Claude's idle there; while
  // it works there, copied for the panel)
  const enterHow: SendHow = inPanel && !chat?.busy ? "takeover" : "enter";
  // (another agent's permission with a No of its own: your reply picks that No, by its own name, then goes as your next
  // message; the box's button, the line under it and the prompt's note row say that name)
  const agentNo = acp && asks === "deny" ? (askChoiceFor(askChoices(chat?.permission), "deny")?.label ?? "") : "";
  // (a command in the box: where it runs, commandRun; its line under the box and the Send button say so)
  const ran = asks ? null : commandRun(text, offers, chat);
  const elsewhere = ran && ran.run !== "here" ? ran.run : "";
  const lastIndex = items.length - 1;
  const last = items[lastIndex];
  const activity = (chat?.activity ?? "").replace(/[….\s]+$/, "");
  const stop = acp ? agentStopOf(chat, who) : stopOf(chat);
  const sums = (review?.files ?? []).reduce((a, f) => [a[0] + (f.added ?? 0), a[1] + (f.removed ?? 0)], [0, 0]);
  const tests = testsText(chat?.review ?? (review ? { editedAt: review.editedAt, tests: review.tests } : null));
  const marked = !!chat && chat.reviewed && !!chat.review;

  // The conversation, drawn again only when it or how it shows changes: not
  // for each key typed in the reply, a dictation's second or a chat's poll
  // (the Chat tab leaves out its tool calls)
  const asking = !!chat?.permission;
  const going = !!chat?.busy;
  // (yours on their way out of it once the conversation has them: as it comes, and each second for the time rules)
  useEffect(() => {
    if (!outgoing.length) return undefined;
    const settle = () => {
      const done = pendingTaken(items, outgoing, Date.now(), !chat?.host);
      if (done.size) setOutgoing((was) => was.filter((p) => !done.has(p.id)));
    };
    settle();
    const tick = setInterval(settle, 1000);
    return () => clearInterval(tick);
  }, [items, outgoing, chat?.host]);
  // (your answers too, as they go: each till the conversation has it)
  useEffect(() => {
    if (!answersOut.length) return undefined;
    const settle = () => {
      const done = answersTaken(items, answersOut, Date.now());
      if (done.size) setAnswersOut((was) => was.filter((p) => !done.has(p.id)));
    };
    settle();
    const tick = setInterval(settle, 1000);
    return () => clearInterval(tick);
  }, [items, answersOut]);
  // A new chat's first message is on its way, or it isn't listed yet: "Starting…" (at once, here)
  const starting = !!chat?.starting || (!!chat?.fresh && outgoing.some((p) => p.state !== "held"));
  // (its dot and state: a new chat's muted, Starting… in the working colour)
  // (a chat you put aside, Mark as Done or Snooze: as its row shows it, chat.shown)
  const headState = starting && chat?.state !== "waiting" ? "working" : chat?.fresh ? "new" : chat?.shown ?? chat?.state ?? "done";
  // Suggested replies: once its turn is over and the box is empty (chipsWanted), not with yours on their way
  const pendingHere = outgoing.length > 0 || answersOut.length > 0 || !!chat?.queued || items.some((it) => it.queued);
  const chipsOn = !!chat && chipsWanted({ on: suggest && conversation, fresh: !!chat.fresh || starting, ended: turn.ended, over: turn.over,
                                          state: chat.state, text, pending: pendingHere, resting: restUntil > 0, sentAt: sentAt.current }, Date.now());
  const chips = useMemo(() => (chipsOn ? chipsOf(turn.asks, turn.ended, usual, hidden, turn.predicted, who) : []), [chipsOn, turn, usual, hidden, who]);
  useEffect(() => {
    if (chips.length) chipsSeen.current = chips;
    else setChipMenu(null);
  }, [chips]);
  useEffect(() => {
    if (!suggest) usualAt.current = 0;
    else if (chat) askUsual();
  }, [suggest, !!chat]);
  const ghost = suggest && conversation && !acp && focused && !offered.items.length && cursor === text.length && text !== ghostOff
    ? completionOf(text, usual, turn.ended, hidden) : "";
  // A chip: sent as if typed (Enter); Shift+click (or Edit Before Sending) puts it in the box
  const takeChip = (c: ReplyChip, edit: boolean) => {
    setChipMenu(null);
    if (!edit) return send(enterHow, false, c.send);
    putText(c.send, c.send.length, true);
  };
  const hideChip = (c: ReplyChip) => {
    setChipMenu(null);
    setHidden((was) => new Set([...was, replyKey(c.send)]));
    post({ type: "hideReply", text: c.send });
    reply.current?.focus();
  };
  // (yours on their way, made as the conversation's items, the same objects while they're the same: their rows too
  // draw nothing as a step comes)
  const shownWas = useRef<PaneItem[]>([]);
  const chatItems = useMemo((): PaneItem[] => (outgoing.length || answersOut.length
    ? reuseItems(shownWas.current, [...items,
       ...answersOut.map((p) => ({ kind: "you" as const, key: `answer-${p.id}`, text: p.text, at: p.at, sending: p.state === "sending", answered: p.answered })),
       ...outgoing.map((p) => ({ kind: "you" as const, key: `pending-${p.id}`, text: p.text, at: p.at, sending: p.state === "sending",
                                 ...(p.state === "held" ? { until: p.until ?? 0 } : {}),
                                 ...(/^[/!]\S/.test(p.text) ? { command: p.text.startsWith("!") ? { shell: true } : {} } : {}) }))])
    : items), [items, outgoing, answersOut]);
  shownWas.current = chatItems;
  // (and the lines opened from a file's name in a reply)
  const shownItems = useMemo(() => withNamed(chatItems, open), [chatItems, open]);
  const answeringFor = useMemo(() => new Set(answersOut.map((p) => p.for).filter(Boolean)), [answersOut]);
  const shownNow = useRef(shownItems);   // (the hovered message's, HoverBar)
  shownNow.current = shownItems;
  // A line before the first item of each new day (dayBreaks), and what came in below since you scrolled up
  const breaks = useMemo(() => dayBreaks(shownItems, tab === "steps"), [shownItems, tab]);
  // (in the past view what Show Later reads isn't new: ↓ Latest there)
  const unseen = useMemo(() => (seen && !past ? newBelow(seen, chatItems, tab === "steps") : 0), [seen, past, chatItems, tab]);
  // The context menu's actions: /compact (what it must keep), when the turn ends while Claude works or asks (typedLater);
  // the handoff prompt, then (the effect below) Claude's note in a new chat's box
  const compactNow = () => {
    send("auto", typedLater(chat), compactCommand(keep, agentSaid.compact?.command));
    setKeep("");
    setCtxMenu(null);
  };
  // The Review tab's commit box: its button, or Ctrl+Enter in it, as in VS Code's own
  const shownFiles = () => (review?.files ?? []).map((f) => f.path); // (Undo All and Commit act on these alone)
  const canCommit = !!commitText.trim() && !!review?.repos.length && !committing;
  const commitNow = () => {
    if (!canCommit) return;
    setCommitting(true);
    post({ type: "commit", message: commitText, shown: shownFiles() });
  };
  const continueNew = () => {
    send("auto", typedLater(chat), HANDOFF_PROMPT);
    setHandoff(true);
    setCtxMenu(null);
    setInfo({ ok: true, message: "Claude writes a handoff note; a new chat opens with it once it's done" });
  };
  useEffect(() => {
    if (!handoff || !chat) return;
    const note = handoffNote(items, chat.state !== "working" && chat.state !== "waiting");
    if (!note) return;
    setHandoff(false);
    post({ type: "handoff", text: handoffDraft(chat.name || "this chat", note) });
    setInfo({ ok: true, message: "The handoff note is in a new chat's box: read it, then send it" });
  }, [handoff, items, chat?.state]);

  // Back to the newest (↓ Latest, a key past the last message or bookmark): at once, and the host reads
  // the chat as at first again when it was read further back (a bookmark's, Show Earlier: "latest"), so
  // each read after is as quick as before; a read further back on its way is given up
  const toEnd = () => {
    const el = list.current;
    keepMade(null);
    follow.current = true;
    seenNow.current = null;
    earlierFrom.current = null;
    laterFrom.current = null;
    keepPlace.current = null;
    setSeen(null);
    setGoing("");
    setPendingJump(null);
    post({ type: "latest" });
    if (el) el.scrollTop = el.scrollHeight;
  };
  // Since you last looked's click: to where you left (on Steps, the first step since), read further back
  // first when it's before what's shown, as a bookmark is gone to
  // (Recap on the line: Claude's /recap, now or when the turn ends; its answer shows under the line)
  const askRecap = () => {
    setRecapBefore(new Set(items.filter((it) => it.kind === "you" && (it.text ?? "").trim() === "/recap").map((it) => String(it.key))));
    send("auto", typedLater(chat), "/recap");
  };
  useEffect(() => {
    if (!away) setRecapBefore(null);
    setOwnRecap(null);
  }, [away]);
  const goAway = () => {
    const key = away ? awayTarget(away, tab === "steps") : "";
    setNewSince((was) => newSinceOf(away, was));   // (where it takes you: the line's there, read or not)
    setAway(null);
    if (!key) return;
    if (shownItems.some((it) => String(it.key) === key)) goToMark(key);
    else if (more) reachMark(key);
  };
  // (New since …'s one timeout: only while there's a line you've seen and the tab in front is at the chat's
  // newest part; scrolling up or another tab in front stops it, a new line starts it again)
  const newSinceRuns = newSinceReading(newSince, tab === "steps", shown && conversation, !seen);
  useEffect(() => {
    if (!newSinceRuns) return;
    const t = window.setTimeout(() => setNewSince(null), NEW_SINCE_READ_MS);
    return () => window.clearTimeout(t);
  }, [newSinceRuns, newSince]);
  // Show More / Show Less (now: whether it shows all of it now). Show Less keeps its button where it
  // was, under the pointer: the text above it folds away, not what's below
  const keepFold = useRef<{ key: string; top: number } | null>(null);
  const toggleFold = (key: string, now: boolean) => (e: MouseEvent) => {
    if (now) keepFold.current = { key, top: (e.currentTarget as HTMLElement).getBoundingClientRect().top };
    setOpen((was) => ({ ...was, [key]: !now }));
  };
  useLayoutEffect(() => {
    const k = keepFold.current, el = list.current;
    keepFold.current = null;
    const b = k && el ? el.querySelector<HTMLElement>(`[data-fold="${CSS.escape(k.key)}"]`) : null;
    if (k && el && b) el.scrollTop += b.getBoundingClientRect().top - k.top;
    if (madeAt.current && !open[madeAt.current.fold]) keepMade(null);
    toMade();
    if (el) measure(el);
  }, [open]);
  // (Ctrl+O: every long text and answered question or plan unfolded, not a step's details; again,
  // each back as it was)
  const foldAll = () => {
    const next = { ...open }, kept: Record<string, boolean> = {};
    for (const it of shownItems) {
      const keys = it.kind === "you" || it.kind === "claude" ? [it.key, `${it.key}/out`] : it.kind === "tool" && askedShows(it) ? [it.key] : [];
      for (const k of keys) {
        if (!allOpen && next[k] !== undefined) kept[k] = next[k];
        if (allOpen || next[k] === false) delete next[k];   // (one you unfolded stays so meanwhile)
      }
    }
    if (allOpen) {
      setAllOpen(false);
      setOpen({ ...next, ...beforeAll.current });
    } else {
      beforeAll.current = kept;
      setOpen(next);
      setAllOpen(true);
    }
  };

  // Search (Ctrl+F): what the tab shows, found a slice at a time (find.mjs findIn: at most ~4 ms
  // at once), again as the chat is read again (Show Earlier: more to search), its count in the bar;
  // the list moves only when you go to a match, and a match in what's folded unfolds it first.
  // The whole chat: the matches in what it doesn't show, before its first item (and in the past view
  // after its last), found by the core (chatFind.ts: read as the past view reads, searched the same),
  // counted with these in the chat's order; one of them gone to: read back to it, as a bookmark is
  const [find, setFind] = useState({ open: false, query: "" });
  // (of: the items searched, as shown then)
  const [found, setFound] = useState<{ hits: FindHit[]; done: boolean; query: string; of?: PaneItem[] }>({ hits: [], done: true, query: "" });
  const [findOn, setFindOn] = useState<FindHit | null>(null);   // (the one gone to)
  const [findGo, setFindGo] = useState(0);         // (a step: the list goes to it once it's drawn)
  const [markAgain, setMarkAgain] = useState(0);   // (scrolled: the rows near the view now)
  const findHit = useRef<FindHit | null>(null);    // (the one gone to: found again as the chat is read again)
  const findInput = useRef<HTMLInputElement>(null);
  const markTimer = useRef(0);
  const onSteps = tab === "steps";
  // (the whole chat's: the core's answer to the newest ask, farAsk; farTo: one in what isn't shown, gone to)
  const [far, setFar] = useState<{ query: string; steps: boolean; before: FindHit[]; after: FindHit[]; done: boolean } | null>(null);
  const farAsk = useRef(0);
  const farLive = useRef(false);   // (asked, not let go since)
  const farTo = useRef<FindHit | null>(null);
  const goFind = (h: FindHit | null) => {
    findHit.current = h;
    setFindOn(h);
  };
  useEffect(() => {
    goFind(null);
    farTo.current = null;
  }, [find.query]);
  useEffect(() => {
    if (!find.open || !find.query) {
      setFound({ hits: [], done: true, query: "" });
      return undefined;
    }
    let next = 0, hits: FindHit[] = [], timer = 0, told = performance.now();
    const slice = () => {
      const r = findIn(shownItems, find.query, onSteps, next, 4, hits);
      hits = r.hits;
      next = r.next;
      if (next >= 0) {
        if (performance.now() - told > 150) {   // (a long search: what it found so far)
          told = performance.now();
          setFound({ hits: hits.slice(), done: false, query: find.query });
        }
        timer = window.setTimeout(slice, 0);
        return;
      }
      setFound({ hits, done: true, query: find.query, of: shownItems });
      // (one further back gone to, read back to now: to it)
      const to = farTo.current, there = to ? hits.find((h) => h.key === to.key && h.n === to.n) : undefined;
      if (there) {
        farTo.current = null;
        toHit(there);
      }
    };
    timer = window.setTimeout(slice, 0);
    return () => window.clearTimeout(timer);
  }, [find.open, find.query, shownItems, onSteps]);
  // (what it doesn't show: before the first item it has, when there's more before it; after the last, in the past view
  // with more after it. The core's search asked a moment after the words or what's shown change; none: let go)
  const findable = (it: PaneItem | undefined) => !!it && it.kind !== "made";
  const farFirst = more ? String(items.find(findable)?.key ?? "") : "";
  const farLast = past?.later ? String([...items].reverse().find(findable)?.key ?? "") : "";
  useEffect(() => {
    if (!find.open || !find.query || !conversation || (!farFirst && !farLast)) {
      setFar(null);
      if (farLive.current) post({ type: "findAll", id: ++farAsk.current, query: "" });
      farLive.current = false;
      return undefined;
    }
    farLive.current = true;
    const id = ++farAsk.current, query = find.query, steps = onSteps;
    setFar((was) => (was && was.query === query && was.steps === steps ? { ...was, done: false } : { query, steps, before: [], after: [], done: false }));
    const t = window.setTimeout(() => post({ type: "findAll", id, query, steps, first: farFirst, last: farLast }), 200);
    return () => window.clearTimeout(t);
  }, [find.open, find.query, onSteps, farFirst, farLast, conversation]);
  // (every match: those before what it shows, its own, those after, each once)
  const shownKeys = useMemo(() => new Set(shownItems.map((it) => String(it.key))), [shownItems]);
  const farOn = !!far && far.query === find.query && far.steps === onSteps;
  const farBefore = useMemo(() => (farOn ? far!.before.filter((h) => !shownKeys.has(h.key)) : []), [farOn, far, shownKeys]);
  const hitsAll = useMemo(() => {
    const after = farOn ? far!.after.filter((h) => !shownKeys.has(h.key)) : [];
    return farBefore.length || after.length ? [...farBefore, ...found.hits, ...after] : found.hits;
  }, [farOn, far, farBefore, found.hits, shownKeys]);
  const findAt = useMemo(() => (findOn ? hitsAll.findIndex((h) => h.key === findOn.key && h.n === findOn.n) : -1), [findOn, hitsAll]);
  const findDone = found.done && (!farOn || far!.done);
  const stepFind = (back: boolean) => {
    const el = list.current;
    if (!el || !hitsAll.length) return;
    if (findAt >= 0) return toHit(hitsAll[findStep(hitsAll, findAt, back, viewOf(el, shownItems))]);
    // (the first step: from where you read, among what it shows; past its first or last match, on to those it doesn't
    // show that way, else round)
    const hits = found.hits, view = viewOf(el, shownItems), index = (key: string) => view.order.get(key) ?? -1;
    let i = -1;
    if (back) for (let k = hits.length - 1; k >= 0 && i < 0; k--) i = index(hits[k].key) <= view.last ? k : -1;
    else i = hits.findIndex((h) => index(h.key) >= view.first);
    const nb = farBefore.length;
    if (i < 0) return toHit(hitsAll[back ? (nb > 0 ? nb - 1 : hitsAll.length - 1) : (nb + hits.length < hitsAll.length ? nb + hits.length : 0)]);
    // (in a long item at the view's edge: from the first match below its top, or going back, the last one above its
    // end; one folded away counts as below)
    const key = hits[i].key;
    const ranges = rangesIn(rowsOf(el, key), find.query, 2000), box = el.getBoundingClientRect();
    let k = i;
    for (; k >= 0 && k < hits.length && hits[k].key === key; k += back ? -1 : 1) {
      const r = hits[k].hidden ? null : ranges[hits[k].n]?.getBoundingClientRect();
      if (back ? !!r && r.top <= box.bottom : !r || r.bottom >= box.top) break;
    }
    toHit(k >= 0 && k < hits.length && hits[k].key === key ? hits[k] : hitsAll[(nb + k + hitsAll.length) % hitsAll.length]);
  };
  // (to that match: unfolded first if it's in what's folded; the list goes there once it's drawn. One in what it
  // doesn't show: read back to it (or on to it, in the past view), then to it once it's searched there)
  const toHit = (h: FindHit) => {
    goFind(h);
    if (!shownKeys.has(h.key)) {
      farTo.current = h;
      reachMark(h.key);
      return;
    }
    farTo.current = null;
    if (h.hidden) setOpen((was) => ({ ...was, [h.key]: true, [`${h.key}/out`]: true }));
    setFindGo((n) => n + 1);
  };
  const openFind = () => {
    if (!conversation) return;
    if (scope.width() < SIDE_WIDE) {   // (side questions or an agent's chat over the chat: the find bar is under them)
      setSideOpen(false);
      closeAgent(false);
    }
    setFind((f) => (f.open ? f : { ...f, open: true }));
    requestAnimationFrame(() => {
      findInput.current?.focus();
      findInput.current?.select();
    });
  };
  const findQuery = (query: string) => {
    if (findTo.current && query !== findTo.current.words) dropFindTo();   // (other words typed: Find a Chat's aren't gone to)
    setFind({ open: true, query });
  };
  const closeFind = () => {
    dropFindTo();   // (Find a Chat's words: not gone to once you've closed the bar)
    setFind((f) => ({ ...f, open: false }));
    goFind(null);
    farTo.current = null;
    clearFindMarks(scope.id);
    reply.current?.focus();
  };
  // A chat Find a Chat found, opened here: the find bar open on the words found, at the match in the message they were
  // found in (a reply of Claude's: read back to it first if it's further back than what's shown), else at the newest
  // match, once the conversation is read and searched
  const findWordsNow = useRef((_f: ChatFind) => {});
  findWordsNow.current = (f) => {
    window.clearTimeout(findReachTimer.current);
    // (a key Talpy Chat can't read back to: none, the newest match)
    findTo.current = f.key && !canReach(f.key) ? { words: f.words } : { ...f };
    if (scope.width() < SIDE_WIDE) {   // (as Ctrl+F: the find bar is under side questions or an agent's chat)
      setSideOpen(false);
      closeAgent(false);
    }
    goFind(null);
    farTo.current = null;
    setFind({ open: true, query: f.words });
    setFindToAgain((n) => n + 1);
    // (the keyboard in the find bar, as Ctrl+F's: Enter goes through the matches. After the box's focus its opening
    // asked for just before, focusReply's)
    window.setTimeout(() => {
      findInput.current?.focus();
      findInput.current?.select();
    }, 0);
  };
  useEffect(() => {
    const f = findTo.current;
    if (!f || !conversation || onSteps || !loaded || loadError || !find.open || find.query !== f.words || !found.done || found.query !== f.words
        || found.of !== shownItems) return;
    if (f.key && !f.reached && !shownItems.some((it) => String(it.key) === f.key)) {
      if (!f.asked) {   // (read back to it: a bookmark's read back on its way gives way, chatRead.ts keeps one)
        findTo.current = { ...f, asked: true };
        setGoing("");
        closeAfterReach.current = "";
        post({ type: "reach", key: f.key });
        findReaching.current = f.key;
        window.clearTimeout(findReachTimer.current);
        findReachTimer.current = window.setTimeout(findToNewest, FIND_REACH_MS);   // (no answer: given up for another read)
      }
      return;
    }
    // (a prompt of yours further back than what's read: further back, as Show Earlier, up to its most)
    if (!f.key && !found.hits.length && more && (f.mores ?? 0) < FIND_MORES) {
      findTo.current = { ...f, mores: (f.mores ?? 0) + 1 };
      earlierFrom.current = String(itemsNow.current[0]?.key ?? "");
      post({ type: "more" });
      return;
    }
    findTo.current = null;
    const i = f.key ? found.hits.findIndex((h) => h.key === f.key) : -1;
    if (i >= 0) toHit(found.hits[i]);
    else if (found.hits.length) toHit(found.hits[found.hits.length - 1]);   // (the newest)
  }, [found, conversation, loaded, loadError, findToAgain]);
  const findKeyNow = useRef((_back: boolean) => {});
  findKeyNow.current = (back) => (find.open && conversation ? stepFind(back) : openFind());
  useEffect(() => () => {
    clearFindMarks(scope.id);
    window.clearTimeout(findReachTimer.current);
  }, []);

  // (Ask from Here: a line above the message side questions see the chat from, whenever a part is picked,
  // the panel open or not: over a narrow view's chat, the open panel hid it)
  const fromLine = sidePart ? sidePart.key : "";
  // (New since …: above the first item since you last looked, on this tab; "New since 14:32")
  const newSinceAt = newSinceKey(newSince, tab === "steps");
  const newSinceLine = newSince ? newSinceText(timeText(newSince.since, today)) : "";
  // The conversation's rows (ItemRow): each drawn again only when its item or its part of the view changed, so a new
  // step draws its own row, not every one. What they do is made once for the view, each calling this drawing's own
  const rowDo = useRef<RowActs>(null!);
  rowDo.current = {
    fold: (key, now, e) => toggleFold(key, now)(e),
    toggle: (key) => setOpen((was) => ({ ...was, [key]: !was[key] })),
    toggleAsked: (key) => setOpen((was) => ({ ...was, [key]: !(was[key] ?? allOpen) })),
    grew: (kept) => {
      const el = list.current;
      if (el && !toMade() && kept && follow.current) el.scrollTop = el.scrollHeight;
      else if (el) measure(el);
    },
    big: setBig,
    release,
    takeBack: (id, edit) => void takeBack(id, edit),
    copyCode,
    sideBySide,
    post,
  };
  const rowActs = useMemo(() => rowActsOf(rowDo), [scope]);
  const steps = useMemo(() => {
    const out: ComponentChildren[] = [];
    const page: RowPage = { open, allOpen, whole, asking, going, split, host: chat?.host ?? "", answering: answeringFor, now: held ? now : 0, who };
    const onSteps = tab === "steps";
    shownItems.forEach((it, i) => {
      const item = rowShown(it, onSteps, answeringFor)
        ? <ItemRow key={it.key} item={it} view={rowView(it, shownItems[i - 1], i === shownItems.length - 1, page)} act={rowActs} />
        : null;
      // (a sibling of its own, keyed, so the message's row stays as it is, and the list where you read)
      const line = it.key === fromLine ? (
        <div key="side-from" class="pane-day pane-from-line" role="separator" title={SIDE_FROM_TIP}><span>{SIDE_FROM_LINE}</span></div>
      ) : null;
      const fresh = it.key === newSinceAt ? (
        <div key="new-since" class="pane-new-since" role="separator" title={NEW_SINCE_TIP}><span><span>{newSinceLine}</span></span></div>
      ) : null;
      // (the first item of a new day the tab shows: its line before it)
      if (breaks.has(it.key) && it.at) {
        out.push(
          <Fragment key={it.key}>
            <div class="pane-day" role="separator"><span>{dayLabel(it.at, today)}</span></div>
            {line}
            {fresh}
            {item}
          </Fragment>,
        );
        return;
      }
      if (line) out.push(line);
      if (fresh) out.push(fresh);   // (right above it: a jump there shows it, goToRow)
      out.push(item);
    });
    return out;
  }, [shownItems, open, allOpen, asking, going, split, tab, held ? now : 0, answeringFor, breaks, today, fromLine, newSinceAt, newSinceLine, rowActs, hour12, who, chat?.host]);
  // (Show Earlier's answer drawn: the row that was first in view back where it was on the screen, the older part above
  // it; from there, with the list no longer at its top, Chromium's scroll anchoring keeps it there as the rows' heights
  // settle: a picture decoded, a diff laid out side by side. Before a bookmark's jump, which goes where it goes)
  useLayoutEffect(() => {
    const k = keepPlace.current, el = list.current;
    keepPlace.current = null;
    if (!k || !el || !conversation) return;
    const row = firstRows(el).get(k.key);
    if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - k.at;
  }, [steps]);
  // (its page loaded anew, the row it was at not in what's drawn: at the list's end, following it, as a page starts)
  useLayoutEffect(() => {
    const key = keptRow.current, el = list.current;
    keptRow.current = "";
    if (!key || !el || !conversation || firstRows(el).has(key)) return;
    follow.current = true;
    el.scrollTop = el.scrollHeight;
  }, [steps]);
  // (New since …, seen on this tab: all of it in the list's view for NEW_SINCE_SEEN_MS with the list at rest,
  // the tab in front and the list done going where it goes, newsince.mjs newSinceLooking; a glimpse as it
  // scrolls past doesn't count: each scroll starts the wait again. Looked at only while it isn't seen here)
  const newSinceSteps = tab === "steps";
  const newSinceUnseen = !!newSince && !newSinceSeenOn(newSince, newSinceSteps) && shown && conversation;
  const newSincePlaced = loaded && !pendingJump && !markGoing;
  const seenWait = useRef<{ timer: number; at: NewSince | null; steps: boolean }>({ timer: 0, at: null, steps: false });
  useEffect(() => {
    const el = list.current, w = seenWait.current;
    const stop = () => {
      window.clearTimeout(w.timer);
      w.timer = 0;
    };
    if (!newSinceUnseen || !el) return stop();
    // (each scroll is a move: the list at rest is NEW_SINCE_SEEN_MS without one)
    const looking = () => {
      const line = el.querySelector<HTMLElement>(".pane-new-since > span");
      const v = el.getBoundingClientRect(), r = line ? line.getBoundingClientRect() : null;
      const inView = !!r && newSinceInView(r.top - v.top, r.height, el.clientHeight);
      return newSinceLooking(newSince, newSinceSteps, shown, inView, true, newSincePlaced);
    };
    const look = (moved: boolean) => {
      if (!looking()) return stop();
      if (w.timer && !moved && w.at === newSince && w.steps === newSinceSteps) return;   // (still waiting)
      stop();
      const at = newSince, steps = newSinceSteps;
      w.at = at;
      w.steps = steps;
      w.timer = window.setTimeout(() => {
        w.timer = 0;
        if (looking()) setNewSince((was) => (was === at ? newSinceSeen(was, steps) : was));
      }, NEW_SINCE_SEEN_MS);
    };
    look(false);
    const onScroll = () => look(true);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [newSinceUnseen, newSince, newSinceSteps, newSincePlaced, steps, card]);
  useEffect(() => () => window.clearTimeout(seenWait.current.timer), []);
  // (the matches marked in the rows near the view, again as they're drawn again or you scroll)
  useEffect(() => {
    const el = list.current;
    if (!find.open || !find.query || !found.hits.length || !el || !conversation) clearFindMarks(scope.id);
    else markFound(el, found.hits, findAt >= 0 ? hitsAll[findAt] : null, find.query, scope.id);
  }, [find.open, find.query, found, findAt, hitsAll, steps, markAgain, conversation, card]);
  useLayoutEffect(() => {   // (a step: to its match, if it isn't in view, a third down the list)
    const el = list.current, h = findHit.current;
    if (!findGo || !el || !h) return;
    const r = markFound(el, found.hits, h, find.query, scope.id);
    const box = r?.getBoundingClientRect() ?? rowsOf(el, h.key)[0]?.getBoundingClientRect();
    if (!box) return;
    const view = el.getBoundingClientRect();
    keepMade(null);
    if (box.top < view.top + 8 || box.bottom > view.bottom - 8) el.scrollTop += box.top - view.top - el.clientHeight / 3;
  }, [findGo]);
  useLayoutEffect(() => {   // (a bookmark to go to once it's drawn: read further back, or the list made again)
    const el = list.current, p = pendingJump;
    if (!p || !el || !conversation) return;
    const row = firstRows(el).get(p.key);
    if (row) {
      const m = madeAt.current;
      setPendingJump(null);
      goToRow(el, row, p.key);
      if (m?.key === p.key) keepMade({ ...m, top: el.scrollTop });   // (a file's line its name just opened)
      if (p.close) closeMarks();
    } else if (!shownItems.some((it) => it.key === p.key)) setPendingJump(null);
  }, [steps, pendingJump, card]);
  // (the bookmarked messages' ribbons: util/ribbons.ts; a tile's, its own rows')
  const ribbons = useMemo(() => ribbonCss(marks.list, place === "tile" ? `:where([data-chat-view="${scope.id}"]) ` : ""), [marks.list]);
  const loadedKeys = useMemo(() => (marksOn ? new Set(shownItems.map((it) => String(it.key))) : new Set<string>()), [marksOn, shownItems]);
  const markedKeys = useMemo(() => keysOf(marks.list), [marks.list]);
  // Talpy Chat's keys (keys.mjs): VS Code's commands send them here (talpyDen.chat.*, bound only
  // while this tab has the focus); each does what its button does, where that button shows
  const jumpPrompt = (down: boolean) => {   // (Ctrl+↑ / Ctrl+↓: your previous / next message, at the list's top)
    const el = list.current;
    if (!el) return;
    keepMade(null);
    const top = el.scrollTop;
    const yours = [...el.querySelectorAll<HTMLElement>(".pane-you[data-key]")].filter((m) => m.parentElement === el);
    const at = (m: HTMLElement) => m.offsetTop - 8;
    const to = down ? yours.find((m) => at(m) > top + 4) : yours.filter((m) => at(m) < top - 4).at(-1);
    if (to) el.scrollTop = at(to);
    else if (down) toEnd();
  };
  // What lies over the view (the list of keys, a picture shown big, a menu, a box of the page's, side questions or an
  // agent's chat where there's no room beside it): while one does, no key sends, clears or answers what's under it
  const covered = () => help || !!big || !!chipMenu || !!editMenu || !!ctxMenu || ((sideShows || agentShows) && !sideWide) || popupOpen() || ownEsc();
  // (an open menu of its settings, a video over the chat or the whole screen: Esc is theirs)
  const ownEsc = () => !!document.fullscreenElement || !!root.current?.querySelector(OWN_ESC);
  // (and what lies over the conversation alone, the find bar and the bookmarks where they cover it: no key answers what it
  // asks while one is open)
  const overIt = () => covered() || find.open || !!root.current?.querySelector(".pane-bookmarks:not(.beside, .clear)");
  const overNow = useRef(overIt);
  overNow.current = overIt;
  const ownEscNow = useRef(ownEsc);
  ownEscNow.current = ownEsc;
  // (the last key with Ctrl, Alt or Cmd pressed in another box: its command comes a moment later, that box gone by then)
  const pressedElsewhere = useRef(0);
  const answerKey = useRef(0); // (the last Alt+Y, Alt+A or Alt+N)
  const heldKey = useRef(0); // (when a key held down last repeated: its command comes a moment later; 0: the last one was pressed)
  // Whether a key for the reply box is: the box shows (both forms: a card's always does), nothing over it, and the
  // keyboard isn't in another box, whose key it was
  const forReply = () => (card || conversation) && !covered() && !keyElsewhere(document.activeElement, reply.current) && Date.now() - pressedElsewhere.current > 1000;
  const onKey = (k: string) => {
    const box = reply.current;
    // (a card draws its row, its last lines, its box and its buttons: a key acts only on those, never sending, allowing
    // or answering what it doesn't show; Ctrl+F shows the tile in full, its find bar open)
    if (card) {
      if (k === "find") {
        onFull?.();
        openFind();
        return;
      }
      if (!CARD_KEYS.has(k) || (k === "sendNow" && !text.trim())) return;
    }
    if ((k === "sendNow" || k === "sendLater" || k === "sendBackground" || k === "clear") && !forReply()) return;
    switch (k) {
      case "sendNow": {   // (in an empty box: the message waiting goes now)
        if (text.trim()) send(enterHow, false, undefined, true);
        else if (!acp) releaseLast();
        else if (Date.now() - heldKey.current > 1000) stopAndSend(); // (the key held down after a message went: its repeats stop nothing)
        return;
      }
      case "sendLater":
        if (chat?.busy && text.trim() && !sending && !elsewhere) send(goesOn ? goesHow : "auto", true);
        return;
      case "sendBackground":
        if (goesOn && text.trim() && !sending && !chat?.busy && !elsewhere) send(goesHow, false);
        return;
      case "clear":   // (as an edit: Ctrl+Z brings it back)
        if (box && box.value) {
          box.focus();
          box.select();
          if (!document.execCommand("delete")) setText("");
        }
        return;
      case "stop":
        if (stop.can && !stopping) {
          setStopping(true);
          post({ type: "stop" });
        }
        return;
      case "allow":
      case "always":
      case "deny": {
        // (a key held down: its repeats, a few ms apart, never answer: the next prompt may be there by then)
        const now = Date.now(), held = now - answerKey.current < HELD_KEY_MS || now - heldKey.current < 1000;
        answerKey.current = now;
        if (held || !chat?.permission || !conversation || covered()) return;
        if (overIt()) setInfo({ ok: false, message: "Close what's open over the conversation (Esc), then answer" });
        else setAskKey({ key: k, at: Date.now(), ask: askKeyOf(chat.permission) });
        return;
      }
      case "promptUp":
      case "promptDown":
        if (conversation) jumpPrompt(k === "promptDown");
        return;
      case "tabChat":
      case "tabSteps":
        showTab(k === "tabChat" ? "chat" : "steps");
        return;
      case "tabReview":
        if (chat && !chat.fresh) showTab("review");
        return;
      case "tasks": {
        const agents = chat?.agents && chat.agents.total > 0 ? chat.agents : null;
        if (!chat?.tasks && !agents) return;
        flipStrip(chat?.tasks ? "tasks" : "agents"); // (the tasks, else the subagents)
        return;
      }
      case "copyLast": {
        const it = lastReply(items);
        if (it) copyItem(it, false);
        else setInfo({ ok: false, message: `${who} hasn't replied in this chat yet` });
        return;
      }
      case "openWindow":
        if (chat && !chat.fresh && !chat.starting) post({ type: "openWindow" });
        return;
      case "help":
        setHelp(true);
        return;
      case "find":
        openFind();
        return;
      case "fold":
        foldAll();
        return;
      case "bookmark":
        if (conversation && !acp) toggleMark(markTarget());
        return;
      case "bookmarks":
        if (!chat || chat.fresh || acp) return;
        if (!marksOn && !sideWide) {   // (side questions or an agent's chat over the chat: the bookmarks' card would be under them)
          setSideOpen(false);
          closeAgent(false);
        }
        if (!conversation) {
          showTab("chat");
          setMarksOn(true);
        } else setMarksOn(!marksOn);
        return;
      case "bookmarkUp":
      case "bookmarkDown":
        if (conversation) stepMark(k === "bookmarkUp");
        return;
      default: {
        const n = /^(chip|edit)([1-9])$/.exec(k);
        if (n && chips[Number(n[2]) - 1] && !covered()) takeChip(chips[Number(n[2]) - 1], n[1] === "edit");
      }
    }
  };
  const keyNow = useRef(onKey);
  keyNow.current = onKey;
  // The right-click menu's actions (editGroups)
  const selectAllNow = useRef((): boolean => false);
  selectAllNow.current = () => {   // (every message, first to last: what's between them too, as a page does)
    const rows = list.current?.querySelectorAll<HTMLElement>(":scope > [data-key]");
    if (!rows?.length) return false;
    const range = document.createRange();
    range.setStartBefore(rows[0]);
    range.setEndAfter(rows[rows.length - 1]);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return true;
  };
  // Quote in Reply: what you selected in the conversation, as a Markdown quote at the top of the box, the
  // cursor under it (quote.mjs withQuote); offered by a "Reply to This" button by the selection (it goes
  // with the selection or a click elsewhere, and follows it through a scroll) and the right-click menu
  const [quoteAt, setQuoteAt] = useState<{ x: number; y: number; text: string } | null>(null);
  const quoteIn = (selected: string) => {
    const q = withQuote(text, selected);
    setQuoteAt(null);
    window.getSelection()?.removeAllRanges();
    putText(q.text, q.cursor, true);
  };
  // Explain This (beside Reply to This, and the right-click menu's): what you selected, asked as a side
  // question at once (the panel opens), on the panel's pick; nothing is added to the chat. It sees what side
  // questions see now: the whole chat, or the part you picked with Ask from Here (an explanation needs what
  // came before: it's never cut on its own)
  const explain = (selected: string) => {
    const q = explainQuestion(selected);
    setQuoteAt(null);
    window.getSelection()?.removeAllRanges();
    if (!q || !sideCan) return;
    openSide();
    askSide(q);
  };
  // The panel's part line clicked: to the chat's line where the part starts (over the chat, the panel makes
  // way first); one further back than what's shown is read first, as a bookmark's
  const showPart = () => {
    if (!sidePart) return;
    const key = sidePart.key;
    if (!sideWide) closeSide(false);
    if (shownNow.current.some((i) => String(i.key) === key)) goToMark(key);
    else reachMark(key);
  };
  // An answer quoted in your reply (as Quote in Reply quotes a selection); over the chat, the panel makes way
  const quoteSide = (s: ShownSide) => {
    if (!s.a) return;
    if (!sideWide) closeSide(false);
    quoteIn(s.a);
  };
  // Where the bar goes, from the live selection: under the bottom of its last line (whichever way it was
  // dragged), by its right end, inside the list's rect (y null: that line is out of the list's view, so the
  // bar is hidden). Reply to This, and Explain This after it where the chat has side questions: as wide as both.
  // (in the view's root, where the bar is placed)
  const barWhere = (h: number, w: number) => {
    const el = list.current, sel = window.getSelection();
    if (!el || !sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(sel.rangeCount - 1);
    let last = range.getBoundingClientRect();
    for (const r of Array.from(range.getClientRects())) if ((r.width > 0 || r.height > 0) && r.bottom >= last.bottom - 0.5) last = r;
    const view = el.getBoundingClientRect();
    const x = Math.max(view.left, Math.min(last.right, view.right - w)), y = barY(last.bottom, view.top, view.bottom, 6, view.bottom - h);
    const at = scope.point(x, y ?? 0);
    return { x: at.x, y: y === null ? null : at.y };
  };
  const offerQuote = () => {
    const el = list.current;
    const sel = window.getSelection();
    const said = sel && !sel.isCollapsed ? sel.toString() : "";
    if (!el || !sel || !said.trim() || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return setQuoteAt(null);
    const at = barWhere(30, sideCan ? 250 : 130);
    setQuoteAt(at ? { x: at.x, y: at.y ?? 0, text: said } : null);
  };
  // The bar goes with the selection (hidden while its last line is out of the list's view) as the list scrolls,
  // is resized or changes (a fold, rows coming in, a window resized): once a frame at most, straight on the
  // bar's style (no render), and nothing runs while none of that happens
  const quoteBar = useRef<HTMLDivElement>(null);
  const placeQuote = () => {
    const bar = quoteBar.current;
    const at = bar ? barWhere(bar.offsetHeight || 30, bar.offsetWidth || (sideCan ? 250 : 130)) : null;
    if (!bar || !at) return;
    bar.style.visibility = at.y === null ? "hidden" : "visible";
    if (at.y !== null) {
      bar.style.top = `${at.y}px`;
      bar.style.left = `${at.x}px`;
    }
  };
  const placeNow = useRef(placeQuote);
  placeNow.current = placeQuote;
  useLayoutEffect(() => {
    if (!quoteAt) return undefined;
    // (the selection gone; a tile's, gone out of the tile: the page has one selection, and another tile's is its own)
    const gone = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || (place === "tile" && !root.current?.contains(sel.anchorNode))) setQuoteAt(null);
    };
    const away = () => setQuoteAt(null);
    let frame = 0;
    const follow = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (list.current !== list0) setQuoteAt(null);   // (the list was made again: what it watched is gone)
        else placeNow.current();
      });
    };
    placeNow.current();   // (before it's drawn: a new selection's bar shows where it goes, whatever the last one's was)
    const el = list.current;
    const list0 = el;
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(follow) : null;
    const rows = new MutationObserver((changes) => {
      for (const c of changes) c.addedNodes.forEach((n) => { if (n instanceof Element) sizes?.observe(n); });
      follow();
    });
    if (el) {
      el.addEventListener("scroll", follow, { passive: true });
      sizes?.observe(el);
      for (const c of Array.from(el.children)) sizes?.observe(c);
      rows.observe(el, { childList: true });
    }
    document.addEventListener("selectionchange", gone);
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("selectionchange", gone);
      window.removeEventListener("blur", away);
      el?.removeEventListener("scroll", follow);
      sizes?.disconnect();
      rows.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [quoteAt, card]);

  const editDo = (at: EditAt, what: EditDo) => {
    const box = reply.current;
    if (at.where === "list") {
      if (what === "copy" && at.chosen) {
        post({ type: "copy", text: at.chosen });
        setInfo({ ok: true, message: "Copied" });
      } else if (what === "quote" && at.chosen.trim()) quoteIn(at.chosen);
      else if (what === "explain" && at.chosen.trim()) explain(at.chosen);
      else if (what === "askFrom" && at.it) askFrom(at.it);
      else if (what === "copyMessage" && at.it) copyItem(at.it, true);
      else if (what === "bookmark" && at.it) toggleMark(at.it);
      else if (what === "selectAll") selectAllNow.current();
      else if (what === "openPicture" && at.picture && !at.picture.cant) openMade(post, at.picture.made);
      else if (what === "savePicture" && at.picture && !at.picture.cant) saveMade(post, at.picture.made);
      return;
    }
    if (!box) return;
    box.focus();
    if (what === "copy" || what === "cut") {
      if (!at.chosen) return;
      post({ type: "copy", text: at.chosen });
      if (what === "cut") document.execCommand("delete");   // (Ctrl+Z brings it back)
    } else if (what === "paste") post({ type: "paste" });   // (VS Code pastes it as for Ctrl+V: a picture too, pasted)
    else if (what === "undo" || what === "redo") document.execCommand(what);
    else if (what === "selectAll") box.select();
  };
  // Esc does the nearest thing first (escTarget): a menu, the big picture, the / and @ list, the find
  // bar, the bookmarks, the keys, the grey completion; only then, in an empty box while Stop shows, it stops Claude. Nothing to do:
  // VS Code has it
  const escapeNow = useRef((): boolean => false);
  escapeNow.current = () => {
    // (in an agent's chat: the panel, once no menu is open; the side questions come back)
    if (agentShows && !chipMenu && !editMenu && !ctxMenu && (document.activeElement as HTMLElement | null)?.closest?.(".pane-agent")) {
      closeAgent();
      return true;
    }
    // (in the side questions panel: its model's menu, else the panel, once no other menu is open)
    if (sideShows && pickOpen) {
      setPickOpen(false);
      return true;
    }
    if (sideShows && !chipMenu && !editMenu && !ctxMenu && (document.activeElement as HTMLElement | null)?.closest?.(".pane-side")) {
      closeSide();
      return true;
    }
    const inBox = !!reply.current && document.activeElement === reply.current;
    // (a card: only what it draws; its find bar, bookmarks and Stop line aren't)
    const what = escTarget({ menu: !!chipMenu || !!editMenu || !!ctxMenu, big: !!big, list: inBox && offered.items.length > 0, find: find.open && conversation && !card,
                             bookmarks: marksOn && conversation && !card, help,
                             ghost: inBox && !!ghost, stop: inBox && text === "" && stop.can && !stopping && !card });
    if (what === "menu") { setChipMenu(null); setEditMenu(null); setCtxMenu(null); }
    else if (what === "find") closeFind();
    else if (what === "bookmarks") closeMarks();
    else if (what === "big") setBig(null);
    else if (what === "list") setDismissed(offered.token);
    else if (what === "help") setHelp(false);
    else if (what === "ghost") setGhostOff(text);
    else if (what === "stop") onKey("stop");
    return what !== "";
  };
  const chipsNow = useRef(chips);
  chipsNow.current = chips;
  const askingNow = useRef(false);
  askingNow.current = !!chat?.permission;
  // (another agent's permission, its choices showing: Enter picks its first allow_once, Esc its first reject_once, as
  // in its own terminal; not from a field, where they're the field's)
  // (the prompt's askKey, while its choices show on the Chat or Steps tab; Enter and Esc: whether it offers the choice
  // each picks, else the key goes on as it would)
  const agentAskNow = useRef({ ask: "", enter: false, escape: false });
  const agentChoices = conversation && acp && chat?.permission && answering === 0 ? askChoices(chat.permission) : [];
  agentAskNow.current = agentChoices.length && chat?.permission
    ? { ask: askKeyOf(chat.permission), enter: !!askChoiceFor(agentChoices, "enter"), escape: !!askChoiceFor(agentChoices, "escape") }
    : { ask: "", enter: false, escape: false };
  // (a view's keys act only while it has the keyboard: the chat page's always, a tile while the focus or the last
  // press went into it, scope.ts)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!scope.isActive()) return;
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      const inField = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true]");
      if (e.ctrlKey || e.altKey || e.metaKey) pressedElsewhere.current = keyElsewhere(e.target, reply.current) ? Date.now() : 0;
      heldKey.current = e.repeat ? Date.now() : 0;
      if (e.key === "Escape" && plain) {
        if (ownEscNow.current()) {
          // (the keyboard somewhere else, in the reply box under a video say: Esc closes what's open all the same)
          const open = document.fullscreenElement ? null : root.current?.querySelector(OWN_ESC);
          const its = open?.closest(".pane-options") ?? open;
          if (open && !its?.contains(e.target as Node | null)) {
            e.preventDefault();
            e.stopPropagation();
            open.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          }
          return;
        }
        if (escapeNow.current()) {
          e.preventDefault();
          e.stopPropagation();
        } else if (agentAskNow.current.escape && !e.isComposing && !overNow.current() && !inField(e.target) && !asideOf(e.target)) {
          e.preventDefault();
          e.stopPropagation();
          setAskKey({ key: "escape", at: Date.now(), ask: agentAskNow.current.ask });
        }
        return;
      }
      // (a key held down: its repeats never answer, askEnter)
      if (askEnter(e) && agentAskNow.current.enter && !overNow.current() && !inField(e.target) && !asideOf(e.target)
          && !(e.target as HTMLElement | null)?.closest?.("button, a, video, [role=menuitem], [role=tab]")) {
        e.preventDefault();
        e.stopPropagation();
        setAskKey({ key: "enter", at: Date.now(), ask: agentAskNow.current.ask });
        return;
      }
      // Ctrl+A outside a field: the whole conversation, as the right-click menu's Select All (not the
      // tab's buttons and header: VS Code's own select-all, which it isn't given)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a") {
        const t = e.target as HTMLElement | null;
        if (!t || !(t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) {
          if (selectAllNow.current()) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
      }
      // F3 / Shift+F3: the next / previous match (the find bar closed: it opens)
      if (e.key === "F3" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (cardNow.current) return; // (a card has no find bar)
        e.preventDefault();
        e.stopPropagation();
        findKeyNow.current(e.shiftKey);
        return;
      }
      // PageUp / PageDown: the conversation a page, from the reply box too (not from another field)
      if ((e.key === "PageUp" || e.key === "PageDown") && plain) {
        const t = e.target as HTMLElement | null;
        const el = list.current;
        if (!el || (t && t !== reply.current && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable))) return;
        e.preventDefault();
        e.stopPropagation();
        keepMade(null);
        el.scrollTop += (e.key === "PageUp" ? -1 : 1) * Math.max(40, el.clientHeight - 40);
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      // (Option+↑ / ↓ on a Mac, Alt+↑ / ↓'s bookmarks: the caret doesn't move too; VS Code's command still runs)
      if (MAC && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && marksNow.current.list.length) {
        e.preventDefault();
        return;
      }
      const chip = /^Digit([1-9])$/.exec(e.code);
      const shown = chip ? chipsNow.current[Number(chip[1]) - 1] : undefined;
      if (shown && e.shiftKey) {   // (Alt+Shift+1…: the chip in the box first; no command of its own)
        e.preventDefault();
        e.stopPropagation();
        keyNow.current(`edit${chip![1]}`);
      } else if (shown || (askingNow.current && /^Key[YAN]$/.test(e.code))) {
        e.preventDefault();   // (a Mac types nothing for it; VS Code's command still runs)
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  // In the app, a key VS Code's commands bind (APP_BINDINGS; the rest are the page's own, as in VS Code: done again
  // they'd send twice) comes as VS Code's webview hands it on: after the page's own handlers (a listener on the
  // window, as the webview's, which a handler that stops the key keeps it from), its command run once the key is
  // done and drawn, as its {type: "key"} message comes then (with the / list open, Ctrl+Enter takes the offer first,
  // then sends it); the key's default kept but for the find key's, as VS Code's webview prevents it. And Plasma's
  // text size keys, the page's own (Ctrl+= or Ctrl++, Ctrl+-, Ctrl+0)
  useEffect(() => {
    if (shell !== "app") return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || !scope.isActive()) return;
      const bound = APP_BINDINGS.find(([binding]) => bindingMatches(binding, e, MAC));
      if (bound) {
        if (bound[1] === CHAT_KEYS["talpyDen.chat.find"]) e.preventDefault();
        setTimeout(() => keyNow.current(bound[1]), 0);
      } else if (e.ctrlKey && !e.altKey && !e.metaKey && ["=", "+", "-", "0"].includes(e.key)) {
        e.preventDefault();
        zoomNow.current(e.key === "-" ? -1 : e.key === "0" ? 0 : 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const textStyle = { "--pane-scale": String(scale), ...(font ? { "--pane-font": font } : {}) };
  // (the reply box and what goes with it, in either form: what it offers, its right-click menu, the box, its
  // pictures, its attach and send buttons)
  const offersList = offered.items.length ? (
    <ul class="pane-offers" role="listbox">
      {offered.items.map((o, i) => (
        <li key={o.text} role="option" aria-selected={i === offerAt} class={(i === offerAt ? "on" : "") + (o.off ? " off" : "")}
          title={o.tip || undefined} onMouseDown={(e) => { e.preventDefault(); take(o); }}>
          {o.run ? <span class="pane-offer-now" aria-label={o.now ? "what it uses now" : undefined}>{o.now ? <Icon name={I.picked} /> : null}</span> : null}
          <code>{o.text}</code>
          {o.about ? <span class="muted grow">{o.about}</span> : null}
          {o.tag ? <span class="pane-offer-tag">{o.tag}</span> : null}
        </li>
      ))}
    </ul>
  ) : null;
  const editPopup = editMenu ? (
    <ViewMenu key={`${editMenu.x},${editMenu.y}`} label={editMenu.where === "box" ? "Reply" : "Conversation"} at={editMenu} onClose={() => setEditMenu(null)}
      groups={editGroups(editMenu, { marked: !!editMenu.it && !!markedKeys[editMenu.it.key], explain: sideCan, marks: !acp, onDo: (what) => editDo(editMenu, what) })} />
  ) : null;
  const replyBox = (
    <div class={"pane-replybox" + (dragging ? " dropping" : "")}
      onDragOver={(e) => {
        if (!dragsFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={dropped}>
    <span class="pane-prompt" aria-hidden="true">›</span>
    <div class="pane-reply-wrap">
    <textarea
      class={"pane-reply" + (chat?.permission && !asks && !acp ? " later" : "")}
      rows={card ? 2 : 3}
      ref={reply}
      placeholder={chat?.permission && !asks && !acp ? "It's asking you something: answer that first"
        : chat?.fresh && !starting ? words(shell).newChatPlaceholder
        : acp ? fillAgent(words(shell)[can.pictures ? "agentReplyPlaceholder" : "agentReplyPlaceholderFiles"], who)
        : words(shell).replyPlaceholder}
      value={text}
      onInput={(e) => {
        const box = e.target as HTMLTextAreaElement;
        setText(box.value);
        setCursor(box.selectionStart);
        historyAt.current = -1;
      }}
      onSelect={(e) => setCursor((e.target as HTMLTextAreaElement).selectionStart)}
      onFocus={() => {
        askOffers();
        setFocused(true);
      }}
      onBlur={() => setFocused(false)}
      onPaste={pasted}
      onContextMenu={(e) => {
        e.preventDefault();
        const box = e.currentTarget;
        setChipMenu(null);
        setEditMenu({ where: "box", x: e.clientX, y: e.clientY, it: null, chosen: box.value.slice(box.selectionStart, box.selectionEnd) });
      }}
      onKeyDown={(e) => {
        const box = e.target as HTMLTextAreaElement;
        // ? in an empty box: the list of keys
        if (e.key === "?" && box.value === "" && !e.ctrlKey && !e.altKey && !e.metaKey) {
          e.preventDefault();
          setHelp(true);
          return;
        }
        // Tab or → at the end: the grey rest of your usual reply
        if (ghost && (e.key === "Tab" || e.key === "ArrowRight") && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          putText(text + ghost);
          return;
        }
        if (offered.items.length) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const n = offered.items.length;
            setOfferAt((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
            return;
          }
          if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.isComposing)) {
            e.preventDefault();
            take(offered.items[Math.min(offerAt, offered.items.length - 1)]);
            return;
          }
        }
        const firstLine = box.value.lastIndexOf("\n", box.selectionStart - 1) < 0;
        const lastLine = box.value.indexOf("\n", box.selectionStart) < 0;
        // (↑ in an empty box: your queued message, still held, back in it first; not in a card, which doesn't show it)
        if (e.key === "ArrowUp" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && box.value === "" && !card) {
          const last = outgoingNow.current.filter((x) => x.state === "held").at(-1);
          if (last && takeBack(last.id, true)) {
            e.preventDefault();
            return;
          }
        }
        if (!e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
            && ((e.key === "ArrowUp" && firstLine && (box.value === "" || historyAt.current >= 0))
                || (e.key === "ArrowDown" && lastLine && historyAt.current >= 0))
            && historyStep(e.key === "ArrowUp" ? 1 : -1)) {
          e.preventDefault();
          return;
        }
        // Enter sends, as in Claude's own prompt (Shift+Enter: a new line). For a
        // terminal that takes no text from outside, Enter copies it and opens its
        // terminal: Claude there never quits on an Enter. For a chat open in VS Code's
        // Claude panel, Enter takes it over here (Take Over Here), once Claude is idle
        // there; while it works there, Enter copies it for the panel.
        // (Ctrl+Enter, Alt+Enter, Ctrl+Shift+Enter: VS Code's commands, talpyDen.chat.*)
        if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) {
          e.preventDefault();
          send(enterHow, false);
        }
      }}
    />
    {ghost ? (
      <div class="pane-ghost" aria-hidden="true"><span class="pane-ghost-typed">{text}</span>{ghost}</div>
    ) : null}
    </div>
    </div>
  );
  const pictures = picturesIn(text).length ? (
    <div class="pane-pictures">
      {picturesIn(text).map((path) => (
        <span key={path} class="pane-picture" title={`A picture for ${who}\n${chat?.host ? `${path}, ${hostWhere(chat.host)}` : path}`}>
          {thumbs[path] ? <img src={thumbs[path]} alt="" /> : <span class="pane-picture-name">{path.split("/").pop()}</span>}
          <button type="button" class="pane-picture-x" title="Take It Out of Your Reply" aria-label="Take It Out of Your Reply"
            onClick={() => setText((t) => withoutPicture(t, path))}>
            <Icon name={I.cancel} tone={T.cancel} />
          </button>
        </span>
      ))}
    </div>
  ) : null;
  // (another agent's: a file is named in your message for it to read, a picture goes in where it takes pictures; none on
  // an SSH host where it takes no pictures, whose files here it can't read: the box's form and a card's alike)
  const attachShown = can.pictures || !chat?.host;
  // (what the working line says; all of it in its tooltip, where the line cuts it off)
  const workingText = (starting && chat?.state !== "working" ? "Starting"
    : (!chat?.atWork || (chat.turnOver && !activity)) && soFar.shells.length ? shellsWaiting(soFar.shells.length)
    : chat?.turnOver ? activity || "Its background work goes on"
    : activity && !(tab === "steps" && last?.kind === "tool" && last.status === "open") ? activity : "Working") + "…";
  const folderText = (chat?.host ? hostLabel(chat.host) + ":" : "") + (chat?.fresh ? chat.fresh.folder : chat?.cwd ?? "");
  const attachButton = (
    <IconButton icon={I.attach} class="pane-attach" label="Attach Files…"
      title={chat?.host ? `Attach Pictures (copied to ${hostLabel(chat.host)})`
        : acp ? fillAgent(words(shell)[can.pictures ? "agentAttachTip" : "agentAttachTipFiles"], who) : words(shell).attachTip}
      onClick={() => post({ type: "pickFiles" })} />
  );
  // (its send buttons: Copy and Open Its Terminal for a terminal that takes no text, Open in Its Claude Code Panel for
  // a chat last open there, Copy and Open Its Panel for one open there, Send When This Turn Ends while it works, and Send)
  const sendButtons = (
    <>
    {panel ? (
      <button type="button" class="btn secondary" disabled={!text.trim() || sending} onClick={() => send("panel", false)}
        title="Your message in its input there, where the chat opens again: press Enter in it">
        Open in Its Claude Code Panel
      </button>
    ) : inPanel ? (
      <>
      {elsewhere ? null : (   // (a command: the main button copies it for the panel)
      <button type="button" class="btn secondary" disabled={!text.trim() || sending} onClick={() => send("panel", false)}
        title="Your message in the clipboard, and the chat's Claude Code panel opened: paste it there">
        Copy and Open Its Panel
      </button>)}
      <button type="button" class="btn secondary" disabled={!text.trim() || sending || !!chat?.busy || !!elsewhere}
        onClick={() => send("background", false)}
        title="Claude continues a copy of this chat here, in the background. Its Claude Code panel keeps the original.">
        Continue as a Copy
      </button>
      </>
    ) : terminal ? (
      <button type="button" class="btn secondary" disabled={!text.trim() || sending} onClick={() => send("copy", false)}>
        Copy and Open Its Terminal
      </button>
    ) : null}
    {/* (another agent's: its Send goes once its turn ends too, so it has this one only while Send Answers what it asks) */}
    {chat?.busy && (!acp || asks) ? (
      <button
        type="button"
        class="btn secondary"
        disabled={!text.trim() || sending || !!elsewhere}
        aria-label="Send When This Turn Ends"
        title={`Send When This Turn Ends\n${keyed(`Kept, and sent once ${who}'s turn is over`, "sendLater")}`}
        onClick={() => send(goesOn ? goesHow : "auto", true)}
      >
        <Icon name={I.later} /><span class="pane-later-label">Send When This Turn Ends</span>
      </button>
    ) : null}
    <button
      type="button"
      class="btn"
      title={elsewhere ? undefined : panel && !asks ? keyed("Go on with it here, in the background: VS Code's Claude panel can "
        + "open it again once it's stopped", "sendBackground")
        : inPanel && !asks ? keyed("Stops Claude in its Claude Code panel, as its Stop button does, and continues this same "
        + "chat here, in the background. The panel can continue it once this background chat is stopped (its ⋯ menu: Stop This Background Chat…).", "sendBackground")
        : terminal && !asks ? keyed("Send, Go On in the Background", "sendBackground")
        : acp && chat?.busy && !asks ? `Send (Enter): it goes once ${who}'s turn ends`
        : chat?.atWork && !asks ? `Send (Enter; ${keyText("sendNow", shell, MAC)}: without the 5 s wait while ${who} works)`
        : "Enter"}
      disabled={!text.trim() || sending || elsewhere === "off" || (goesOn && !!chat?.busy && !elsewhere)
                || (asks ? answering > 0 : !elsewhere && !!chat?.permission && (chat.route === "tmux" || chat.where === "background"))}
      onClick={() => send(goesOn && !elsewhere ? goesHow : "auto", false)}
    >
      {elsewhere === "terminal" && inPanel ? <>Copy and Open Its Panel</>
        : elsewhere === "terminal" ? <><Icon name={I.terminal} />Open in a Terminal</>
        : elsewhere === "page" ? <><Icon name={I.permissions} />Open Permissions</>
        : elsewhere === "picker" ? <><Icon name={I.send} />{ran?.arg ? "Set for This Chat" : "List Them"}</>
        : asks ? <><Icon name={asks === "plan" ? I.edit : asks === "question" ? I.send : I.deny} tone={asks === "deny" || asks === "decline" ? T.deny : undefined} />{agentNo ? agentAnswerSend(agentNo) : REPLY_ANSWERS[asks].send}</>
        : <><Icon name={I.send} />{sending ? "Sending…" : panel ? "Go On in Talpy Chat" : inPanel ? "Take Over Here" : terminal ? "Send, Go On in the Background" : chat?.fresh && !starting ? "Start" : "Send"}</>}
    </button>
    </>
  );
  // (a picture pasted or dropped in an SSH host's chat: copied there once you say so; one on its way into the box)
  const pictureOffer = offer.length ? (
    <div class="confirm pane-offer">
      {offer.map((p) => <img src={p.url} alt="" />)}
      <span>Copy {offer.length > 1 ? `these ${offer.length} pictures` : "this picture"} to {hostLabel(chat?.host ?? "")}? {who} there can only open {offer.length > 1 ? "them" : "it"} there.</span>
      <button type="button" class="btn secondary small" onClick={() => {
        for (const p of offer) savePicture(pendingAt(p.at, p.url), p);
        setOffer([]);
        reply.current?.focus();
      }}>Copy</button>
      <button type="button" class="btn secondary small" onClick={() => {
        setOffer([]);
        reply.current?.focus();
      }}>Cancel</button>
    </div>
  ) : null;
  const pictureSaving = saving ? (
    <div class={"pane-hint" + (goes ? " ask-buttons" : "")}>
      <span>
        {chat?.host ? `Copying ${saving > 1 ? `${saving} pictures` : "the picture"} to ${hostLabel(chat.host)}…` : "Adding it to your reply…"}
        {goes ? ` Your message is sent once ${saving > 1 ? "they're" : "it's"} in.` : ""}
      </span>
      {goes ? <button type="button" class="btn secondary small" title="Don't send it yet" onClick={() => setGoes(null)}>Cancel</button> : null}
    </div>
  ) : null;
  // (a / command sent before the chat's commands were read: out of the box, on its way once they are)
  const readingLine = reading ? (
    <div class="pane-hint ask-buttons">
      <span>Reading the chat's commands… {commandName(reading.typed)} is sent once they're in</span>
      <button type="button" class="btn secondary small" title={reading.yours ? "Don't send it: back into the box" : "Don't send it"}
        onClick={() => {
          setReading(null);
          if (reading.yours) setText((t) => boxWith(reading.typed, t));
          reply.current?.focus();
        }}>Cancel</button>
    </div>
  ) : null;
  // (a tile's chat that's gone: its conversation missing and nothing runs it, deleted; not a running chat whose
  // transcript isn't written yet. Its note in either form, with the tile's Close)
  const gone = place === "tile" && loadMissing && (chat?.where ?? "closed") === "closed";
  // (a screen reader says it as it comes, at once when something failed)
  const infoLine = info ? (
    <div class={info.ok ? "pane-info" : info.warn ? "pane-info caution" : "pane-info bad"} role={info.ok ? "status" : "alert"}>{info.message}</div>
  ) : null;
  // (with the words it's about: right over the box, which stays where it stands however long this is)
  const mayLine = may ? <div class="pane-info bad" role="alert">{may.message}</div> : null;
  const goneNote = gone ? <GoneNote onClose={onClose} /> : null;
  // Its bar (chat/ChatBar.tsx): on the chat page, its own, over the view (its name, state, machine, colour, tools and ⋯);
  // in a tile, its frame's (area/Frame.tsx), which has the rest: the view draws its tools into the frame's slot (in
  // full: a card has none). Its tools: the text size, Move to a Claude Code Panel, Remote Control, its window or terminal
  const barTools = (
    <>
      <span class="pane-sizes">
        <IconButton icon={I.zoomOut} label="Smaller Text" title="Smaller Text (Ctrl+wheel)" disabled={scale <= TEXT_SCALES[0] + 0.001} onClick={() => zoomNow.current(-1)} />
        <IconButton icon={I.zoomIn} label="Larger Text" title="Larger Text (Ctrl+wheel)" disabled={scale >= TEXT_SCALES[TEXT_SCALES.length - 1] - 0.001} onClick={() => zoomNow.current(1)} />
      </span>
      {chat?.canMove && can.vscodePanel ? (
        <IconButton
          icon={I.moveTo}
          label="Move to a Claude Code Panel…"
          title={"Move to a Claude Code Panel…\nGo on with this chat in a Claude Code panel: Claude quits in its terminal (the terminal stays open) and the chat reopens in a Claude Code panel. Asks first; a chat that's working or waiting for you is stopped only once you say so."}
          onClick={() => post({ type: "moveToClaudeCode" })}
        />
      ) : null}
      {chat && !chat.fresh && chat.remoteSwitch && can.remoteControl ? (
        // Remote Control on or off in a background chat (pressed while it's on)
        <IconButton
          icon={I.remoteControl}
          label={chat.remoteControl ? "Turn Off Remote Control" : "Turn On Remote Control"}
          title={remoteSwitchTitle(!!chat.remoteControl, chat.remoteCan !== false)}
          pressed={!!chat.remoteControl}
          disabled={rcAsking || chat.remoteCan === false}
          onClick={() => { setRcAsking(true); post({ type: "remoteControl", on: !chat.remoteControl }); }}
        />
      ) : null}
      {chat && !chat.fresh && !chat.starting && !acp ? (
        chat.where === "background" ? (
          <IconButton
            icon={I.terminal}
            label="Open in a Terminal"
            title={keyed("Open in a Terminal", "openWindow") + "\nThe background chat in a terminal too (claude attach): what it shows there, and its own prompts. It goes on running; nothing is lost."}
            onClick={() => post({ type: "openWindow" })}
          />
        ) : (
          // (its terminal's icon: the window icon is a tile's Open in Its Own Window, beside it; a panel has no terminal)
          <IconButton
            icon={chat.where === "claude" ? I.openWindow : I.terminal}
            label="Open Its Window"
            title={keyed("Open Its Window", "openWindow") + "\nThe terminal or Claude Code panel the chat runs in; a chat that isn't running reopens in a terminal, or in a Claude Code panel where Click opens says so."}
            onClick={() => post({ type: "openWindow" })}
          />
        )
      ) : null}
    </>
  );
  // (what its tools draw by: a tile's are drawn into its frame's slot again only when one of these changed)
  const toolsKey = [card, scale <= TEXT_SCALES[0] + 0.001, scale >= TEXT_SCALES[TEXT_SCALES.length - 1] - 0.001, chat?.canMove, chat?.fresh ? 1 : 0,
                    chat?.starting, chat?.remoteSwitch, chat?.remoteControl, chat?.remoteCan, rcAsking, chat?.where, acp].join("|");
  // (the chat page's bar: VS Code's action bar to the keys, its tools' too)
  const pageBar = useActionBar(BAR_KEYS);
  // What its ⋯ adds after the chat's own items (read as the menu opens): the tools its bar's width hides, and Readable
  // column (talpyDen.chatWidth), for every chat; in VS Code's side bar, Close Chat
  const viewItemsNow = useRef<() => MenuEntry[][]>(() => []);
  viewItemsNow.current = () => {
    const tools = place === "page" ? pageBar.ref.current : root.current?.closest(".area-tile-in")?.querySelector(`:scope > .area-frame .${BAR_TOOLS}`) ?? null;
    return [[...hiddenTools(tools), { id: "view:column", label: READABLE_COLUMN, checked: column, title: READABLE_COLUMN_TIP, run: () => readable(!column) }],
            ...(config.inView ? [[{ id: "view:close", label: CLOSE_CHAT, title: CLOSE_CHAT_TIP, run: () => post({ type: "closeChat" }) }]] : [])];
  };
  const viewItems = useMemo(() => () => viewItemsNow.current(), []);
  // (the chat page's bar's menu: its ⋯'s and a right-click's on it)
  const barMenu = chat?.menu ? { facts: chat.menu, where: "header" as const, post: (act: ChatAct, id: number) => post({ type: "chatAct", act, id }), extra: viewItems } : null;
  // The chat page's bar as its window's title bar (the app's window with no frame of the desktop's: util/shell.ts
  // titleBar; components/WindowControls.tsx): its icon, its name and its empty space the window's drag region, its
  // buttons, its state and its machine not (they keep their clicks and tooltips), the window's buttons at its end; its
  // colour as it is; dimmed while the window isn't focused, as VS Code's title bar (<html>'s window-inactive: no view
  // draws again for the window's focus). A right-click on it but on its
  // buttons (the desktop's on its drag region: the app says where) opens the chat's menu with the window's items after
  // it (Minimize, Maximize or Restore, Close); on its buttons, the chat's menu as before. A new chat's, the window's alone
  const titled = place === "page" && !!titleBar;
  const barNow = useRef(barMenu);
  barNow.current = barMenu;
  const nameNow = useRef("");
  nameNow.current = chat?.name ?? "";
  const titleMenu = useRef((at: { x: number; y: number }) => {
    const menu = barNow.current;
    if (!menu) return openBarMenu(at, nameNow.current || "Talpy Chat", [windowItems(CLOSE_KEY)]);
    openChatMenuAt(at, { ...menu, extra: () => [...menu.extra(), windowItems(CLOSE_KEY)] });
  }).current;
  useEffect(() => (titled ? onWindowMenu(titleMenu) : undefined), []);
  const barRightClick = (e: JSX.TargetedMouseEvent<HTMLElement>) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target.closest(".chat-bar-actions")) return barMenu ? chatMenuOn(barMenu).onContextMenu?.(e) : undefined;
    const selection = getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(target, true)) return;
    e.preventDefault();
    titleMenu({ x: e.clientX, y: e.clientY });
  };
  // (a tile's: its tools in its frame's bar, in a host element of their own in its slot, drawn as they change)
  const slotHost = useMemo(() => (place === "tile" ? document.createElement("span") : null), []);
  const slotDrawn = useRef("");
  useLayoutEffect(() => {
    if (!slotHost) return;
    const slot = root.current?.closest(".area-tile-in")?.querySelector(`:scope > .area-frame .${BAR_TOOLS}`);
    if (!slot) return;
    if (slotHost.parentElement !== slot) {
      slotHost.className = "chat-bar-tools-in";
      slot.appendChild(slotHost);
      slotDrawn.current = "";
    }
    const bar = barSlot(slot);
    bar.items = card ? null : viewItems;
    if (slotDrawn.current === toolsKey) return;
    slotDrawn.current = toolsKey;
    render(card ? null : <Fragment>{barTools}</Fragment>, slotHost);
    bar.restop();
  });
  useLayoutEffect(() => () => {
    if (!slotHost) return;
    render(null, slotHost);
    slotHost.remove();
  }, []);
  // A tile's card: the dashboard's row for its chat (the area's), its summary (area/CardSummary.tsx: the last exchange,
  // Claude's reply rendered, and what it does now), and its reply box, two lines high, with its send and attach buttons
  // (what goes wrong said under them, as in full); nothing in it moves
  if (card) {
    return (
      // (as in full, so the view's root is the same element in either form: ViewSeen's provider over it, and Open Its Chat's)
      <ViewSeen.Provider value={shown}>
      <AgentChatOpen.Provider value={agentOpener}>
      <div class="chat-view card" ref={root} data-chat-view={scope.id} tabIndex={-1}>
        <div class={"pane pane-card" + (column ? "" : " pane-fill")} style={textStyle}>
          {help ? <KeysHelp onClose={() => setHelp(false)} place={place} agent={acp ? { who, pictures: can.pictures } : null} /> : null}
          {row}
          {goneNote}
          <CardSummary items={items} chat={chat} />
          {/* (its machine out of reach: the tag its window's header has) */}
          {chat?.host && chat.watchTrouble ? <Tag text={hostLabel(chat.host)} caution title={hostTip(chat.host, chat.watchTrouble)} /> : null}
          {infoLine}
          {offersList}
          {editPopup}
          {mayLine}
          {replyBox}
          {readingLine}
          {pictures}
          {pictureOffer}
          {pictureSaving}
          <div class="pane-buttons">
            {attachShown ? attachButton : null}
            {sendButtons}
          </div>
        </div>
      </div>
      </AgentChatOpen.Provider>
      </ViewSeen.Provider>
    );
  }
  return (
    // (its blinking dots hold still while nobody sees it, as its Talpy does; an unfolded agent's Open Its Chat opens its panel)
    <ViewSeen.Provider value={shown}>
    <AgentChatOpen.Provider value={agentOpener}>
    {/* (its root: the size its parts go by, the containing block of its fixed panels and menus, styles.css .chat-view)
        (a tile's can take the keyboard itself: Ctrl+Tab to it while it asks something; it doesn't grow in, as the chat page
        does: nothing moves a tile's text with a transform) */}
    <div class={"chat-view" + (place === "page" ? " with-bar" : "") + (titled ? " titled" : "")} ref={root} data-chat-view={scope.id} tabIndex={place === "tile" ? -1 : undefined}
      style={sideW ? { "--side-w": sideWidthCss(sideW) } : undefined}>
    {/* (the chat page's bar, over its view, the whole width: a tile's is its frame) */}
    {place === "page" ? (
      <div class={"chat-bar pane-head" + (chat?.menu?.color ? " colored" : "") + (titled ? " titlebar" : "")}
        {...barColor(chat?.menu?.color ?? null)} {...(barMenu ? chatMenuOn(barMenu) : {})} {...(titled ? { onContextMenu: barRightClick } : {})}>
        {/* (while the working line says the turn's own time, the bar doesn't say a second one) */}
        <BarTitle name={chat?.name ?? ""} heading legacy="pane" host={chat?.host || undefined} trouble={chat?.watchTrouble || ""} icon={agent.icon} agent={agent.acp}
          tone={chat?.reason === "failed" ? "st-failed" : chat?.notRunning && !starting ? "st-not-running" : `st-${headState}`} short={starting && chat?.fresh ? undefined : chat?.stateShort}
          state={starting && chat?.fresh ? "starting" : soFar.turn && chat?.state === "working" && chat.stateShort ? chat.stateShort
            : (chat?.stateText ?? "") + (chat?.ago ? ` · ${chat.ago}` : "")} />
        <div class="chat-bar-actions" role="toolbar" aria-label={chat?.name || "Talpy Chat"} ref={pageBar.ref} {...pageBar.props}>
          <span class={BAR_TOOLS}>{barTools}</span>
          {/* its menu, after its tools: the chat's own (its row's, shared/chatMenu.ts; nothing in a new chat's) */}
          {barMenu ? <ChatMenuButton {...barMenu} /> : null}
        </div>
        {/* (its window's buttons, at its end, and VS Code's 4 px resizer across its top, hidden while the window's maximized) */}
        {titled ? <WindowControls /> : null}
        {titled ? <div class="resizer" /> : null}
      </div>
    ) : null}
    <div class={"pane" + (column ? "" : " pane-fill") + (place === "page" ? " pane-grow" : "") + (panelBeside ? " side-beside" : "")} style={textStyle}>
      {ribbons ? <style>{ribbons}</style> : null}
      {big ? <BigPicture src={big.src} onOpen={() => post({ type: "openPicture", path: big.path })} onClose={() => setBig(null)} /> : null}
      {help ? <KeysHelp onClose={() => setHelp(false)} place={place} agent={acp ? { who, pictures: can.pictures } : null} /> : null}
      <div class="pane-folder">
        {/* whose it is, as its row says it: Claude's with the account it goes on with, where there's more than one agent or
            account (a click opens its menu's Share or Move to Another Account…) */}
        {chat?.account ? (
          <Tag text={chat.account} title={`The account this chat goes on with${chat.menu?.moveAccount ? ". Click to move it to another one." : ""}`}
            onClick={chat.menu?.moveAccount ? () => post({ type: "chatAct", act: { act: "moveAccount" } }) : undefined} />
        ) : null}
        {chat ? <Tag {...(({ tag, title }) => ({ text: tag, title }))(acp ? agentTag(who)
          : whereTag(starting ? "background" : chat.where, chat.terminalApp, chat.fresh?.account))} /> : null}
        {chat && chat.where === "background" && attachedTag(chat.attached) ? (
          <Tag {...(({ tag, title }) => ({ text: tag, title }))(attachedTag(chat.attached)!)} />
        ) : null}
        {/* what its row in the list says of it too, what it is first (its permission mode), then what a click does
            (shared, Remote Control, Keeps going, its plan, its context); its subagents: their line under the header
            (AgentStrip) says what the row's Subagents tag does, and more */}
        {chat && modeText(chat.mode) ? (
          <Tag text={modeText(chat.mode)} warning={chat.mode === "bypassPermissions"} title={modeTagTitle(chat.mode, !!chat.modeSwitch)}
            onClick={chat.modeSwitch ? () => post({ type: "chatAct", act: { act: "pickMode" } }) : undefined} />
        ) : null}
        {/* shared: a click opens its menu's Share or Move to Another Account…, where the menu has it */}
        {chat?.shared ? (
          <SharedTag shared={chat.shared} title={sharedTagTitle({ shared: chat.shared, profile: chat.profile, alsoOn: chat.alsoOn } as Session)} share={!!chat.menu?.share} why={chat.menu?.moveWhy}
            onClick={chat.menu?.moveAccount || chat.menu?.share ? () => post({ type: "chatAct", act: { act: "moveAccount" } }) : undefined} />
        ) : null}
        {chat?.alsoOn?.length ? <Tag icon={I.share} caution text={alsoOnTag(chat.alsoOn)} title={alsoOnTitle(chat.alsoOn)} /> : null}
        {chat?.apart?.length ? (
          <Tag icon={I.share} caution text={APART_TAG} title={apartTitle(chat.apart)}
            onClick={chat.menu?.moveAccount || chat.menu?.share ? () => post({ type: "chatAct", act: { act: "moveAccount" } }) : undefined} />
        ) : null}
        {/* Remote Control on: claude.ai/code and the Claude app show it (a click opens its page there) */}
        {chat?.remoteControl ? (
          <Tag icon={I.remoteControl} text={REMOTE_CONTROL_TAG} active title={REMOTE_CONTROL_TIP}
            onClick={() => post({ type: "openRemoteControl" })} />
        ) : null}
        {/* it keeps going after every usage limit, as its row says (a click switches that off) */}
        {chat?.menu?.kept ? <KeptTag kept={chat.menu.kept} onOff={() => post({ type: "chatAct", act: { act: "keepGoing", on: false } })} /> : null}
        {chat?.plan ? (
          <Tag icon={I.plan} text="Plan" title={`${chat.plan.title}\nThe plan this chat made. Click to read it.`} onClick={() => post({ type: "openPlan" })} />
        ) : null}
        {soFar.context && !chat?.fresh ? <ContextPill ctx={soFar.context} open={!!ctxMenu} agent={acp ? agentSaid : undefined} who={who}
          onOpen={(tag) => setCtxMenu(ctxMenu ? null : tag)} /> : null}
        {chat?.usage && !chat.fresh ? <UsagePill usage={chat.usage} /> : null}
        <span class="pane-path" title={folderText || undefined}>{folderText}</span>
      </div>
      {/* (one scroller for the three, however many are unfolded: it gives way before what's asked and the reply box do) */}
      <div class="pane-strips">
        {chat?.tasks ? (
          <TaskStrip key={chat.chatId} tasks={chat.tasks} open={strip.tasks} onToggle={() => flipStrip("tasks")} />
        ) : null}
        {chat?.workflows?.runs.length ? <WorkflowStrip key={chat.chatId} workflows={chat.workflows} host={chat.host} post={post} /> : null}
        {can.subagents && chat?.agents && chat.agents.total > 0 ? (
          <AgentStrip key={chat.chatId} agents={chat.agents} withKey={!chat.tasks} open={strip.agents}
            onToggle={() => flipStrip("agents")} host={chat.host} post={post} />
        ) : null}
      </div>
      <div class="pane-tabs" role="tablist" ref={tabsRow}>
        {(["chat", "steps"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} class={tab === t ? "on" : ""} onClick={() => showTab(t)}
            title={`${t === "chat" ? `Your messages and ${who}'s replies` : `${who}'s steps too: each tool call`} (${MAC ? "Cmd" : "Ctrl"}+${t === "chat" ? 1 : 2})`}>
            {t === "chat" ? "Chat" : "Steps"}
          </button>
        ))}
        {chat?.fresh ? null : (
          <button type="button" role="tab" aria-selected={tab === "review"} class={tab === "review" ? "on" : ""} onClick={() => showTab("review")}
            title={`The files it changed (${MAC ? "Cmd" : "Ctrl"}+3)`}>
            {chat?.changes ? `Review ±${chat.changes}${chat.reviewPending ? " •" : ""}` : "Review"}
          </button>
        )}
        {/* (its side questions, and how many it has: on every tab alike, as the bookmarks after them) */}
        {sideCan ? (
          <button type="button" class="pane-tabs-side" aria-pressed={sideShows && !agentShows} aria-label={SIDE_BUTTON} title={SIDE_TIP}
            onClick={() => (sideShows && !agentShows ? closeSide() : openSide())}>
            <Icon name={I.sideQuestions} />
            {shownSides.length ? <span class="pane-tabs-count">{shownSides.length}</span> : null}
          </button>
        ) : null}
        {/* (the chat's bookmarks: on every tab alike, so the row is the same on each) */}
        {marks.list.length || marksOn ? (
          <button type="button" class="pane-tabs-marks" aria-pressed={marksOn} aria-label="Bookmarks"
            title={`${keyed("Bookmarks in This Chat", "bookmarks")}\n${keyText("bookmarkSteps", shell, MAC)}: the one before / after what you read`}
            onClick={() => onKey("bookmarks")}>
            <Icon name={I.bookmarked} />
            {marks.list.length}
          </button>
        ) : null}
      </div>
      {infoLine}
      {conversation ? null : mayLine}
      {goneNote}
      {/* (what it asks, said by a screen reader as it comes, on any tab: there before it, so it's heard) */}
      <div class="dialog-unseen pane-asks" aria-live="polite">{chat?.permission ? askLine(chat.permission, who) : null}</div>

      {conversation ? (
        <>
          {/* (its key: never the element Review's list then is, which the chat's own scrolling would move) */}
          <div
            key="conversation"
            class="pane-list"
            ref={list}
            onScroll={(e) => {
              const el = e.currentTarget;
              listTop.current = el.scrollTop;
              if (madeLeft(el)) keepMade(null);
              measure(el);
              if (find.open && find.query) {
                window.clearTimeout(markTimer.current);
                markTimer.current = window.setTimeout(() => setMarkAgain((n) => n + 1), 120);
              }
              keepSoon();
            }}
            onWheel={(e) => {
              if (!e.ctrlKey) {
                if (away) setAway(null);   // (you scroll: you read it yourself)
                return;
              }
              e.preventDefault();
              zoom(e.deltaY < 0 ? 1 : -1);
            }}
            onTouchMove={away ? () => setAway(null) : undefined}
            onMouseUp={(e) => { if (e.button === 0) window.setTimeout(offerQuote, 0); }}
            onPointerDown={away ? (e) => { if (e.target === e.currentTarget) setAway(null); } : undefined}
            onContextMenu={(e) => {
              const t = e.target as HTMLElement;
              if (t.closest("input, textarea")) return;   // (the find bar's field: VS Code's own menu)
              e.preventDefault();
              const row = t.closest<HTMLElement>(".pane-you[data-key], .pane-claude[data-key]:not(.pane-asked)");
              const it = row ? shownNow.current.find((i) => String(i.key) === row.dataset.key) ?? null : null;
              // (a picture the chat made or read, a video: its line, or the picture or the player itself)
              const pic = t.closest<HTMLElement>(".pane-made[data-picture]");
              const made = pic ? shownNow.current.find((i) => String(i.key) === pic.dataset.key)?.made ?? null : null;
              setChipMenu(null);
              // (the page has one selection: a tile's Copy copies what's selected in it, not in another tile)
              const sel = window.getSelection();
              const mine = !!sel && (place === "page" || (!!root.current?.contains(sel.anchorNode) && root.current.contains(sel.focusNode)));
              const chosen = mine ? sel!.toString() : "";
              setEditMenu({ where: "list", x: e.clientX, y: e.clientY, it, chosen, picture: made ? { made, cant: pic!.dataset.cant ?? "" } : null });
            }}
          >
            {find.open ? (
              <FindBar query={find.query} count={!find.query ? "" : found.query ? findCount(hitsAll.length, findAt, findDone) : "…"} input={findInput}
                onQuery={findQuery} onStep={stepFind} onClose={closeFind} />
            ) : null}
            {/* (room for the bar above the first row, so Show Earlier isn't under it: it's above what you read, which stays put) */}
            {find.open ? <div class="pane-find-room" aria-hidden="true" /> : null}
            {more ? (
              <button type="button" class="btn secondary small pane-more"
                onClick={() => { earlierFrom.current = String(itemsNow.current[0]?.key ?? ""); post({ type: "more" }); }}>
                Show Earlier
              </button>
            ) : null}
            {(!loaded || loadError) && !gone && !(loadError && loadClosed) ? <div class={`muted center${loadError && !loadMissing ? " bad" : ""}`}>{loadError || "Reading the chat…"}</div> : null}
            {loadError && loadClosed ? (
              // (another agent's chat that's closed: its Reopen opens it as Recent chats does, a message too; why the last
              // Reopen didn't, beside it)
              <div class="muted pane-closed">
                <span>{loadClosed.name ? `The chat “${loadClosed.name}” is closed.` : CLOSED_CHAT}</span>
                {loadError !== CLOSED_CHAT ? <span class="bad">{loadError}</span> : null}
                <button type="button" class="btn secondary small" disabled={reopening} title="Reopen this chat in Talpy Chat. Sending a message reopens it too."
                  onClick={() => { setReopening(true); post({ type: "reopen" }); }}>
                  {reopening ? "Reopening…" : "Reopen"}
                </button>
              </div>
            ) : null}
            {chat?.fresh && !shownItems.length ? (
              <div class="muted center pane-new">
                {chat.fresh.plan ? `A new chat on ${chat.fresh.account} in ${chat.fresh.folder}, to carry out “${chat.fresh.plan}”.`
                  : `A new chat on ${chat.fresh.account} in ${chat.fresh.folder}.`}
                <br />
                Your first message starts it in the background. Here you reply, answer what Claude asks and see what it changed; open it in a terminal any time.
              </div>
            ) : null}
            {steps}
            {past ? (
              <div class="pane-past-end">
                <span class="muted small">{past.later ? "An earlier part of the chat: newer steps aren't shown below" : "An earlier part of the chat"}</span>
                {past.later ? (
                  <button type="button" class="btn secondary small"
                    onClick={() => { laterFrom.current = String(itemsNow.current.at(-1)?.key ?? ""); post({ type: "later" }); }}>
                    Show Later
                  </button>
                ) : null}
                <button type="button" class="btn secondary small" title="Back to the newest part of the chat (End)" onClick={toEnd}>
                  Back to Latest
                </button>
              </div>
            ) : null}
            {!past && (chat?.state === "working" || starting) ? (
              <div class="pane-item pane-working">
                <span class="pane-gutter">
                  <TalpyIcon state="thinking" moving={shown && !still} />
                </span>
                <span class="grow" title={workingText + (stop.elsewhere ? `\n${stop.elsewhere}` : "")}>{workingText}</span>
                {soFar.turn && chat?.state === "working" ? <TurnMeta turn={soFar.turn} shown={shown} /> : null}
                {stop.can ? (
                  <button type="button" class="btn secondary small pane-stop" title={`${stop.title} (Esc, in an empty box)`} disabled={stopping}
                          onClick={() => { setStopping(true); post({ type: "stop" }); }}>
                    <Icon name={I.stopTurn} />{stopping ? "Stopping…" : "Stop"}
                  </button>
                ) : null}
              </div>
            ) : null}
            {!past && chat?.state === "working" && soFar.shells.length ? <ShellLines shells={soFar.shells} steps={tab === "steps"} /> : null}
            <NamedFiles list={list} items={shownItems} host={chat?.host ?? ""} show={showMade} folds={foldsMade} />
            <HoverBar list={list} itemOf={(key) => shownNow.current.find((it) => it.key === key)} copied={copiedKey} onCopy={(it) => copyItem(it, true)}
              marked={(key) => !!markedKeys[key]} onMark={toggleMark} hovered={hoverKey} marks={!acp} />
            {/* (↓ Latest whenever it isn't at its newest, ↓ 3 new once something came in below: at the list's
                bottom, over it, so it moves nothing; gone at the end (the past view's: its bar says Back to
                latest there). Nothing in it moves) */}
            {seen && loaded && shownItems.length ? (
              <div class="pane-below-at">
                <button type="button" class="pane-below" title={newHint(unseen)} onClick={toEnd}>
                  <span aria-hidden="true">↓ </span>{newText(unseen)}
                </button>
              </div>
            ) : null}
          </div>
          {/* (the chat's bookmarks: over the list's top right, or beside it; outside it, so it's laid out alone) */}
          {marksOn ? (
            <BookmarkList marks={marks.list} loaded={loadedKeys} more={more || !!past} after={past ? lastAt(itemsNow.current) : undefined} settled={settled} going={markGoing} current={current}
              findOpen={find.open} besideOk={column && !panelBeside} list={list} scope={scope} mac={MAC} onGo={goFromList} onRemove={(m) => changeMark(m, false)} onClose={closeMarks} />
          ) : null}
          {/* (Since you last looked: a line under the list, above what it asks and your reply; not over the
              list, where it hid the working line. It comes with the tab's first read, before you read) */}
          {away ? (
            <div class="pane-away" role="status">
              <button type="button" class="pane-away-go" title={awayTip(away, timeText(away.since, Date.now()))} onClick={goAway}>
                <strong>{awayHead(away)}:</strong> {awayParts(away, !!chat?.permission).join(" · ")}
              </button>
              {acp && !ownRecap ? (
                <button type="button" class="pane-away-recap" title={OWN_RECAP_TIP}
                  onClick={() => { setOwnRecap(recapOf(past ? [] : items, chat?.tasks ?? null, away)); reply.current?.focus(); }}>
                  {RECAP_BUTTON}
                </button>
              ) : null}
              {!acp && !awayRecap(away, claudeRecap, items, recapBefore) ? (
                <button type="button" class="pane-away-recap" disabled={!!text.trim() || !!recapBefore}
                  title={text.trim() ? BOX_IN_USE : RECAP_TIP} onClick={askRecap}>
                  {recapBefore ? "Recapping…" : RECAP_BUTTON}
                </button>
              ) : null}
              <button type="button" class="pane-away-x" title="Close" aria-label="Close" onClick={() => setAway(null)}>
                <Icon name={I.close} />
              </button>
            </div>
          ) : null}
          {away && awayRecap(away, claudeRecap, items, recapBefore) ? (
            <div class="pane-away-recap-text"><strong>{RECAP_HEAD}</strong> {awayRecap(away, claudeRecap, items, recapBefore)}</div>
          ) : null}
          {away && ownRecap ? (
            <div class="pane-away-recap-text" role="region" aria-label={OWN_RECAP_HEAD}>
              {ownRecap.map((l) => <div key={l.head}><strong>{l.head}:</strong> {l.text}</div>)}
            </div>
          ) : null}
          {chat?.permission ? <AskHold ask={chat.permission} height={askH} onKeep={keepAskH}><AskBox chat={chat.chatId} ask={(acp && soFar.asks.find((p) => p.request === chat.permission!.request)) || chat.permission} onAnswer={answer} busy={answering > 0} pressed={askKey} keyed={keyed} who={who} answered={answered}
            onTerminal={chat.where === "background" && !acp ? () => post({ type: "openWindow" }) : undefined}
            onStop={acp ? () => { setStopping(true); post({ type: "stop" }); } : undefined} stopping={stopping} /></AskHold> : null}
          {chat?.queued ? (
            <div class="pane-queued">
              {/* (its background service refused it while the chat ran something in the background: tried again
                  then, why on hover, while that's to come; one with an error waits for you: queuedRetryAt) */}
              <span title={(chat.queued.retryAt && chat.queued.refused) || undefined}>
                {chat.queued.retryAt ? `Tries again at ${clockText(chat.queued.retryAt)}` : "Sent when this turn ends"}: {chat.queued.prompt}{chat.queued.error ? ` (${chat.queued.error})` : ""}
              </span>
              <div class="pane-queued-acts">
                {canStopAndSend ? (
                  <button type="button" class="btn secondary small" disabled={stopping} onClick={stopAndSend}
                    title={`${stopAndSendTitle(who, (chat.queued.count ?? 1) > 1)} (${keyText("sendNow", shell, MAC)}, in an empty box)`}>
                    <Icon name={I.send} />{stopping ? "Stopping…" : "Stop and Send"}
                  </button>
                ) : null}
                <button type="button" class="btn secondary small" onClick={() => setUnqueueAsk(unqueueAsk === chat.queued!.id ? "" : chat.queued!.id)}>
                  <Icon name={I.cancel} tone={T.cancel} />Cancel
                </button>
              </div>
            </div>
          ) : null}
          {chat?.queued && unqueueAsk === chat.queued.id ? (
            <div class="confirm">
              <span>{(chat.queued.count ?? 1) > 1
                ? `Cancel your ${chat.queued.count} messages to “${chat.name || "the chat"}”? They aren't sent, and their text goes back in the box.`
                : `Cancel your message to “${chat.name || "the chat"}”? It isn't sent, and ${chat.queued.back ? "its text goes back in the box" : "its text is gone"}.`}</span>
              <button type="button" class="btn secondary small" onClick={() => { setUnqueueAsk(""); post({ type: "unqueue" }); }}>
                <Icon name={I.cancel} tone={T.cancel} />{(chat.queued.count ?? 1) > 1 ? "Cancel Them" : "Cancel It"}
              </button>
              <button type="button" class="btn secondary small" onClick={() => setUnqueueAsk("")}>{(chat.queued.count ?? 1) > 1 ? "Keep Them" : "Keep It"}</button>
            </div>
          ) : null}
          {offersList}
          {chat?.fresh && !starting ? <NewChatOptions id={scope.id} fresh={chat.fresh} models={chat.models} post={post} /> : null}
          {acp && !chat?.fresh && !agentSaid.closed && agentSaid.configOptions?.length ? (
            <AgentOptions id={scope.id} options={agentSaid.configOptions} who={who} models={chat?.models} picked={optionsPicked} onPick={pickOption} post={post} />
          ) : null}
          {chips.length ? (
            <div class="pane-chips" role="toolbar" aria-label="Suggested replies">
              {chips.map((c, i) => (
                <button key={c.send} type="button" title={i < 4 ? `${c.title} (Alt+${i + 1}; with Shift: in the box first)` : c.title} aria-label={`${c.usual ? "Your usual reply" : "Answer"}: ${c.send}`}
                  class={`btn secondary small pane-chip${c.usual ? "" : " asked"}${c.recommended ? " recommended" : ""}`}
                  onClick={(e) => takeChip(c, e.shiftKey)}
                  onContextMenu={(e) => { e.preventDefault(); setChipMenu({ chip: c, x: e.clientX, y: e.clientY }); }}>
                  {c.label}
                </button>
              ))}
            </div>
          ) : null}
          {editPopup}
          {/* (under the right-click menu, which has the same two: hidden while it's open, kept and placed) */}
          {quoteAt ? (
            <div class={"pane-quote-at" + (editMenu ? " under-menu" : "")} ref={quoteBar} style={{ left: `${quoteAt.x}px`, top: `${quoteAt.y}px` }}
              onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
              <button type="button" class="pane-quote-btn"
                title={`${QUOTE_BUTTON}: what you selected, as a quote at the top of your reply`}
                onClick={() => quoteIn(quoteAt.text)}>
                <Icon name={I.quote} />{QUOTE_BUTTON}
              </button>
              {sideCan ? (
                <button type="button" class="pane-quote-btn" title={EXPLAIN_TIP} onClick={() => explain(quoteAt.text)}>
                  <Icon name={I.explain} />{EXPLAIN_BUTTON}
                </button>
              ) : null}
            </div>
          ) : null}
          {ctxMenu && soFar.context && (!acp || agentSaid.compact) ? (
            <ViewMenu label="Context" at={{ under: ctxMenu, start: true }} onClose={() => setCtxMenu(null)} groups={[
              [
                { part: <div class="pane-ctx-said">{acp ? agentContextHint(soFar.context) : contextNumbers(soFar.context)}</div> },
                // (another agent's: only where its command takes words, by the agent's own hint)
                ...(acp && !agentSaid.compact?.hint ? [] : [{ field: true, part: (
                  <input type="text" class="pane-ctx-keep" placeholder={agentSaid.compact?.hint ?? COMPACT_KEEP} value={keep} aria-label={agentSaid.compact?.hint ?? COMPACT_KEEP}
                    onInput={(e) => setKeep(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (!ownEnter(e) || text.trim()) return;
                      ctxMenu.focus();
                      compactNow();
                    }} />
                ) }]),
                ...(text.trim() ? [{ part: <div class="pane-ctx-said">{BOX_IN_USE}</div> }] : []),
                { id: "compact", label: compactLabel(turnWaits(chat)), disabled: !!text.trim(), run: compactNow },
                ...(acp && agentSaid.compact ? [{ part: <div class="pane-ctx-said">{compactByTip(who, agentSaid.compact)}</div> }] : []),
              ],
              ...(acp ? [] : [[
                { id: "continue", label: handoff ? "Waiting for Claude's handoff note…" : "Continue in a New Chat…", disabled: handoff || !!text.trim(), run: continueNew },
                { part: <div class="pane-ctx-said">{HANDOFF_CAPTION}</div> },
              ]]),
            ]} />
          ) : null}
          {chipMenu ? (
            <ViewMenu key={`${chipMenu.x},${chipMenu.y}`} label="Suggested reply" at={chipMenu} onClose={() => setChipMenu(null)} groups={[[
              { id: "edit", label: "Edit Before Sending", run: () => takeChip(chipMenu.chip, true) },
              ...(chipMenu.chip.usual ? [{ id: "hide", label: "Don't Suggest This", run: () => hideChip(chipMenu.chip) }] : []),
            ]]} />
          ) : null}
          {mayLine}
          {replyBox}
          {readingLine}
          {pictures}
          {pictureOffer}
          {pictureSaving}
          {soFar.context && !chat?.fresh && (!acp || agentSaid.compact) && contextLevel(soFar.context) === "high" ? (
            <div class={`pane-hint pane-ctx-near lvl-high`}>
              {contextText(soFar.context)} ·{" "}
              <button type="button" class="linklike" aria-haspopup="menu" title={agentSaid.compact ? compactByTip(who, agentSaid.compact) : undefined}
                onClick={(e) => setCtxMenu(ctxMenu ? null : e.currentTarget)}>
                Compact Now…
              </button>
            </div>
          ) : null}
          {offerSetup ? (
            <div class="pane-hint ask-buttons">
              <span>Set up dictation? It installs faster-whisper, speech to text that runs on this computer, and its base speech model: about {offerSetup} MB from pypi.org and huggingface.co into ~/.local/share/talpy-den/whisper, no sudo needed; a few minutes. What you say never leaves the computer. Other models: Talpy Den: Dictation Models…</span>
              <button type="button" class="btn" onClick={() => { setOfferSetup(0); post({ type: "dictate", action: "setup" }); }}>Set Up</button>
              <button type="button" class="btn secondary" onClick={() => setOfferSetup(0)}>Not Now</button>
            </div>
          ) : null}
          {offerModel ? (
            <div class="pane-hint ask-buttons">
              <span>To dictate, {offerModel} needs a speech model: download its base model (142 MB) from huggingface.co? It's kept in ~/.local/share/talpy-den/whisper; what you say never leaves the computer. Other models: Talpy Den: Dictation Models…</span>
              <button type="button" class="btn" onClick={() => { setOfferModel(""); post({ type: "dictate", action: "getModel" }); }}>Download</button>
              <button type="button" class="btn secondary" onClick={() => setOfferModel("")}>Not Now</button>
            </div>
          ) : null}
          <div class="pane-foot">
          <div class="pane-hint">{(chat ? commandHint(ran, chat.route, chat.host, chatOptions) : null)
            ?? (chat?.fresh || starting ? newChatHint(chat?.fresh ?? { account: "", folder: "", plan: "", model: "", effort: "", mode: "" }, starting)
            : chat && acp ? (agentNo ? agentAnswerHint(who, agentNo, chat.host) : agentHint(who, chat.host, chat.state))
            : chat ? routeHint(chat.route, chat.state !== "done" || !!chat.busy, chat.where === "background" ? "bg" : "", chat.host, asks, !!chat.busy) : "")}</div>
          <div class="pane-buttons">
            {/* (icons, as in the widget; what dictation is doing shows beside the microphone) */}
            <button type="button" class={"icon-btn pane-mic" + (dictating === "recording" ? " on" : "")}
              disabled={dictating === "starting" || dictating === "writing" || dictating === "model" || dictating === "setup"}
              title="Dictate: say your reply, click again to stop, and it's written down where you're typing. On this computer only (whisper): what you say doesn't leave it. The speech model: Talpy Den: Dictation Models…"
              aria-label={micText}
              onClick={() => {
                if (dictating === "") setDictating("starting"); // (until it records, or says why not: no second recorder)
                post({ type: "dictate", action: "toggle" });
              }}>
              <Icon name={dictating === "recording" ? I.stop : I.dictate} />
              {dictating === "" || dictating === "starting" ? null : <span>{micText}</span>}
            </button>
            {dictating === "recording" ? (
              <IconButton icon={I.cancel} tone={T.cancel} label="Stop, Don't Write It Down" onClick={() => post({ type: "dictate", action: "cancel" })} />
            ) : null}
            {attachShown ? attachButton : null}
            {can.pictures ? <IconButton icon={I.screenshot} label="Screenshot…" title="Screenshot: pick a region of the screen, its picture goes in your reply"
              onClick={screenshot} /> : null}
            {sendButtons}
          </div>
          </div>
        </>
      ) : (
        <>
          <div key="review" class="pane-list">
            {!review ? (
              <div class={`muted${reviewError ? " bad" : ""}`}>
                {reviewLoading ? "Comparing its files with how they were before the chat…" : reviewError || "Nothing to review yet"}
              </div>
            ) : review.files.length === 0 ? (
              <div class="muted">No changed files: they're as they were before this chat.</div>
            ) : (
              <>
                <div class="review-head">
                  <strong>
                    {plural(review.files.length + (review.unshown ?? 0), "file")} changed since the chat started <span class="add mono">+{sums[0]}</span> <span class="del mono">−{sums[1]}</span>
                  </strong>
                  {tests ? <TestsTag tests={tests} /> : null}
                  {/* (every file side by side in VS Code's changes view, as the dashboard's ±N did; a host's or a
                      container's chat: in VS Code connected to it, its files there, as each file's Diff) */}
                  {can.reviewActs ? (
                    <button type="button" class="btn secondary small"
                      title={"Every file as it was before the chat and now, side by side, in VS Code's changes view" + (config.local ? "" : REMOTE_DIFF_TIP)}
                      onClick={() => post({ type: "diff", path: "*" })}>
                      Open All in VS Code
                    </button>
                  ) : null}
                  <IconButton icon={I.sideBySide} label="Side by Side" pressed={split}
                    title="Side by Side: each change as before | after, where the tab is wide enough; else removed and added lines one after the other."
                    onClick={() => sideBySide(!split)} />
                </div>
                {review.unshown ? (
                  <div class="muted">
                    {`The first ${review.files.length.toLocaleString("en-US")} are shown here. ` + (can.undo ? "Undo All and Commit leave the others alone." : "")}
                  </div>
                ) : null}
                {review.leftOut ? <div class="muted">{review.leftOut}</div> : null}
                {review.files.map((f) => (
                  <div key={f.path} class="review-file">
                    <div class="review-line">
                      <button type="button" class="pane-tool-line" aria-expanded={!!openFiles[f.path]} onClick={() => setOpenFiles({ ...openFiles, [f.path]: !openFiles[f.path] })}>
                        <Icon name={I.folded} class={"pane-fold" + (openFiles[f.path] ? " open" : "")} />
                        <span class="pane-tool-text mono">
                          {f.label}
                          {f.created ? " (new)" : ""}
                          {f.deleted ? " (removed)" : ""}
                        </span>
                      </button>
                      {f.added !== null ? <span class="add mono">+{f.added}</span> : null}
                      {f.removed !== null ? <span class="del mono">−{f.removed}</span> : null}
                      {f.binary || f.unknown ? <span class="muted small">{f.binary ? "binary" : "no earlier version kept"}</span> : null}
                      {!f.unknown && can.reviewActs ? (
                        <button type="button" class="btn secondary small" title={"In VS Code's diff editor" + (config.local ? "" : REMOTE_DIFF_TIP)}
                          onClick={() => post({ type: "diff", path: f.path })}>
                          Diff
                        </button>
                      ) : null}
                      {!f.unknown && can.undo ? (
                        <IconButton icon={I.undo} label="Undo This File" title={"Undo This File\nAsks first. Puts it back as it was before this chat."}
                          onClick={() => setUndoAsk(f.path)} />
                      ) : null}
                    </div>
                    {undoAsk === f.path ? (
                      <div class="confirm">
                        <span>{f.created ? `Delete ${f.label} for good? The chat made it; what you changed in it since is lost too.` : `Put ${f.label} back as it was before this chat? Later changes to it are lost too.`}</span>
                        <button type="button" class="btn secondary small" onClick={() => { setUndoAsk(""); post({ type: "undo", path: f.path }); }}><Icon name={I.undo} />Undo</button>
                        <button type="button" class="btn secondary small" onClick={() => setUndoAsk("")}>Cancel</button>
                      </div>
                    ) : null}
                    {openFiles[f.path] && f.diff.length ? <Diff lines={f.diff} path={f.path} split={split} onSplit={sideBySide} width={scope.width() - 12} /> : null}
                    {openFiles[f.path] && !f.diff.length && f.unknown && f.now?.length ? (
                      <>
                        <div class="muted small">No earlier version was kept, so this is how it is now:</div>
                        <Listing lines={f.now} path={f.path} />
                      </>
                    ) : null}
                  </div>
                ))}
              </>
            )}
          </div>
          {/* (above the buttons that open them, not at the end of a list that may scroll) */}
          {commitOpen && review ? (
            <div class="commit-box">
              <div>
                {review.repos.length
                  ? `Commit only these files in ${review.repos.map((r) => `“${showControls(r)}”`).join(", ")} (yours that aren't this chat's stay as they are):`
                  : "None of these files is in a git repository."}
              </div>
              <textarea
                class="pane-reply mono"
                rows={6}
                aria-label="Commit message"
                value={commitText}
                onInput={(e) => {
                  setCommitText((e.target as HTMLTextAreaElement).value);
                  setCommitEdited(true);
                }}
                onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && !e.repeat && ownEnter(e)) commitNow(); }}
              />
              <div class="pane-buttons">
                <button type="button" class="btn secondary" onClick={() => setCommitOpen(false)}>Cancel</button>
                <button type="button" class="btn" title={`Commit (${MAC ? "Cmd" : "Ctrl"}+Enter)`} disabled={!canCommit} onClick={commitNow}>
                  {committing ? "Committing…" : "Commit"}
                </button>
              </div>
            </div>
          ) : null}
          {undoAsk === "*" ? (
            <div class="confirm">
              <span>Put {review?.unshown ? "the files shown here" : "all of them"} back as they were before this chat? Files it made are deleted for good; later changes to them are lost too.</span>
              <button type="button" class="btn secondary small" onClick={() => { setUndoAsk(""); post({ type: "undo", path: "*", shown: shownFiles() }); }}><Icon name={I.undo} />Undo All</button>
              <button type="button" class="btn secondary small" onClick={() => setUndoAsk("")}>Cancel</button>
            </div>
          ) : null}
          <div class="pane-buttons">
            <IconButton icon={I.refresh} label="Compare Again"
              onClick={() => { setReviewLoading(true); post({ type: "review", again: true }); }} />
            <span class="spacer" />
            {/* (Claude Code's: another agent's chat keeps no record to undo from (undo), nor acts on its changes from here
                (reviewActs: commit them, mark them reviewed); Compare Again is everyone's) */}
            {can.undo ? (
              <button type="button" class="btn secondary" disabled={!review?.files.length} onClick={() => setUndoAsk("*")}><Icon name={I.undo} />Undo All…</button>
            ) : null}
            {can.reviewActs ? (
              <>
                <button type="button" class="btn secondary" disabled={!review?.files.length || !review.repos.length} onClick={() => setCommitOpen(!commitOpen)}>
                  <Icon name={I.commit} />Commit These Files…
                </button>
                <button
                  type="button"
                  class={marked ? "btn secondary" : "btn"}
                  title={marked ? "Click to mark it not reviewed." : "Its ±N on the dashboard is no longer highlighted, until it changes files again."}
                  onClick={() => post({ type: "reviewed", on: !marked })}
                >
                  {marked ? <Icon name={I.reviewed} tone={T.reviewed} /> : <Icon name={I.markReviewed} />}
                  {marked ? "Reviewed" : "Mark Reviewed"}
                </button>
              </>
            ) : null}
          </div>
        </>
      )}
    </div>
    {/* (an agent's chat, in the side questions' place while it's open; side questions: outside the chat's column, so
        it's laid out alone; made only while open) */}
    {agentShows ? (
      <AgentPanel agentId={agentId} answers={agentAnswer} row={agentOf(chat, agentId)} chat={chat} wide={sideWide} anchor={tabsRow} scope={scope}
        drafts={agentDrafts} sending={agentRelay.sending} sent={agentRelay.sent} note={agentRelay.note} style={textStyle} onRelay={relayAgent}
        onClose={() => closeAgent()} onCopyCode={copyCode} onBig={setBig} post={post} />
    ) : sideShows ? (
      <SidePanel items={shownSides} wide={sideWide} anchor={tabsRow} scope={scope} shown={shown} still={still} loaded={loaded} asked={askedCount} draft={sideDraft}
        pick={sidePick} pickOpen={pickOpen} setPickOpen={setPickOpen} note={sideNote} style={textStyle}
        line={sideLine(sidePart, sides.list, sidePick, Date.now(), soFar.context?.used ?? 0)} part={!!sidePart}
        onAsk={(q) => askSide(q)} onPick={pickSide} onRemove={removeSide} onRemoveAll={removeAllSides} onAgain={againSide} onAskWhole={askWholeSide}
        onCopy={(s) => { if (s.a) post({ type: "copy", text: s.a }); }} onQuote={quoteSide} onCopyCode={copyCode} onWhole={wholeChat} onShowPart={showPart} onFold={foldSide} onClose={() => closeSide()} />
    ) : null}
    {/* (beside the chat, its edge: a drag makes it wider or narrower) */}
    {panelBeside ? <SideGrip view={root} onKeep={keepSideW} /> : null}
    {/* (the chat page in its colour: framed in it, round the whole page, as a tile is: styles.css .chat-frame-edge) */}
    {place === "page" && chat?.menu?.color ? <div class="chat-frame-edge" aria-hidden="true" {...barColor(chat.menu.color)} /> : null}
    </div>
    </AgentChatOpen.Provider>
    </ViewSeen.Provider>
  );
}
