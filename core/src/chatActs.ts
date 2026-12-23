// What each act of the chat menu does (shared/chatMenu.ts): the action the chat's row button ran before its menu took
// it, for the chat as the core knows it (its id and host, its commands from the core's own state). The same for a
// dashboard row's chatAct (DashboardPages) and Talpy Chat's header (ChatPanes' pane), and for VS Code and the app.

import type { Actions, ActResult } from "./actions";
import { isAcp, type AgentId } from "./agents";
import type { ChatPanes } from "./chatPanes";
import type { Dashboard } from "./dashboard";
import type { ChatAct } from "./shared/chatMenu";
import { canHide, goOnAt, holdAsk, holdSaid, machineStatus, markIdOf, queuedChat, snoozeUntil, type SnoozeFor } from "./shared/model";
import type { ChatRef, RecentChat, Session, ViewState } from "./shared/types";

// What another coding agent's chat refuses of the menu (Claude Code's own: its helpers act on a Claude chat by its id,
// and a claude-acp chat has the id of the Claude chat it is), each by its name in the menu: nothing its menu offers
// (shared/chatMenu.ts agentMenuFacts)
const AGENT_REFUSED: Partial<Record<ChatAct["act"], string>> = {
  keepGoing: "Keep going after limits", goOn: "Go on at the limit's reset", share: "Share or move to another account",
  moveAccount: "Move to another account", moveToClaudeCode: "Move to a Claude Code panel", remoteControl: "Remote Control",
  pickMode: "Permission mode",
};
function agentRefused(act: ChatAct["act"]): string | null {
  const feature = AGENT_REFUSED[act];
  return feature ? `${feature} is available for Claude Code chats only.` : null;
}
const NO_TALPY_CHAT = "Talpy Chat isn't available here.";

// (queueContinue: what came of it, as runChatAct's)
export interface ChatActDeps { actions: Actions; panes: ChatPanes | undefined; dash: Dashboard; queueContinue(chat: ChatRef, keep: boolean): Promise<ActResult> }

// When a chat a usage limit stopped goes on by itself (a minute after the limit resets: goOnAt), and the account
// it's on, as the core knows it: its row or recent chat (this computer's, or its SSH host's), else one of the recent
// chats a bigger check listed (Show N more: more, the dashboard's moreRecentChat). at 0: no limit stops it now; null:
// that chat isn't listed any more
export function queueContinueOf(state: ViewState, chat: ChatRef,
  more: (host: string | undefined, key: string) => { chat: RecentChat; groupId: string } | null): { at: number; account: string } | null {
  const where = machineStatus(state, chat.host);
  for (const g of where?.groups ?? []) {
    const item = [...(g.sessions ?? []), ...(g.recent ?? []), ...(g.starred ?? [])].find((x) => x.key === chat.key);
    if (item) return { at: goOnAt(item), account: g.title };
  }
  const listed = more(chat.host, chat.key);
  const group = listed && where?.groups.find((g) => g.id === listed.groupId);
  return listed && group ? { at: goOnAt(listed.chat), account: group.title } : null;
}

// A chat's go-on queued (keep: and it keeps going after every later limit), as its row's Go on at and Keep going
// queue it; else the line that says why not
const NOT_QUEUED = "Couldn't queue it: that chat isn't listed any more, or no usage limit stops it now.";
export async function queueGoOn(dash: Dashboard, actions: Actions, chat: ChatRef, keep: boolean): Promise<ActResult> {
  const found = queueContinueOf(dash.state(), chat, (host, key) => dash.moreRecentChat(host, key));
  if (found?.at) return outcome(await actions.queueContinue(chat, found.at, found.account, keep));
  dash.setActionError(NOT_QUEUED);
  return { ok: false, message: NOT_QUEUED };
}

// What an action said of itself (an ActResult; anything else is no answer: not done, so a switch flips back)
function outcome(said: ActResult): ActResult {
  const r = said as unknown;
  return r && typeof r === "object" && typeof (r as ActResult).ok === "boolean"
    ? { ok: (r as ActResult).ok, message: String((r as ActResult).message ?? "") } : { ok: false, message: "" };
}

// A usage limit stopped it and nothing is queued to go on with it: its Keep going queues the go-on and keeps going
// after (as the row's Keep going beside Go on at)
function atLimit(dash: Dashboard, chat: ChatRef): boolean {
  const state = dash.state();
  if (queuedChat(state.status, chat.chatId || chat.sessionId, chat.host)) return false;
  return !!queueContinueOf(state, chat, (host, key) => dash.moreRecentChat(host, key))?.at;
}

// The act, for chat (as the core found it: never one a page made up), and what came of it: the switches' (Star, Keep
// going after limits, Notify me) and a colour's say whether their action took, which the page that asked is told
// (chatActDone: a switch flips back only then); the rest report their own failures and say ok
export async function runChatAct(o: ChatActDeps, chat: ChatRef, act: ChatAct): Promise<ActResult> {
  if (isAcp(chat.profileDir as AgentId)) {
    const refused = agentRefused(act.act);
    if (refused) {
      o.dash.setActionError(refused);
      return { ok: false, message: refused };
    }
    if (act.act === "stop") {   // (through Talpy Chat, as its Stop)
      const r = o.panes ? await o.panes.interrupt(chat) : { ok: false, message: NO_TALPY_CHAT };
      if (!r.ok) o.dash.setActionError(`Couldn't stop ${chat.name || "the chat"}: ${r.message}`);
      return { ok: r.ok, message: r.message };
    }
  }
  switch (act.act) {
    case "color":
      return outcome(await o.actions.mark(chat, { color: act.color }));
    case "notify":
      return outcome(await o.actions.mark(chat, { notify: act.on }));
    case "star":
      return outcome(await o.actions.star("chats", markIdOf(chat), chat.host, act.on));
    case "keepGoing":
      if (act.on && atLimit(o.dash, chat)) return outcome(await o.queueContinue(chat, true));
      return outcome(await o.actions.keepGoing(chat, act.on)); // (an SSH host's too: kept here)
    case "window":
      // (Talpy Chat: its own window in the app, its tab in VS Code; a made-up chat has none, and it says it didn't take:
      // a tile dragged out of the app's window closes only once its window opened)
      if (!o.panes || o.actions.demoOnly()) return { ok: false, message: "" };
      o.panes.open(chat, "chat", false);
      break;
    case "tab":
      // (Open in ▸ Editor Tab, VS Code's: its pane in a tab of its own, one in the side bar moved there; a made-up chat has none)
      if (!o.panes || o.actions.demoOnly()) return { ok: false, message: "" };
      o.panes.openInTab(chat);
      break;
    case "sideBar":
      // (Open in ▸ Side Bar, VS Code's: its pane in Talpy Chat's view in the side bar, one in a tab moved there)
      if (!o.panes || o.actions.demoOnly()) return { ok: false, message: "" };
      o.panes.openInSideBar(chat);
      break;
    case "tile":
    case "full":
      // (Open in ▸ Chat area, side by side, and Chat area: its pane in a tile of the app's dashboard window, shown, beside the
      // others or in place of the chat of the one you were in last; its own window, if it's open, closes once the tile is
      // made; where there's no chat area, VS Code, it didn't take; a made-up chat has no pane)
      if (!o.panes?.tilesHere) return { ok: false, message: "" };
      if (!o.actions.demoOnly()) o.panes.showTile(chat, "chat", true, act.act === "full");
      break;
    case "defaultSetting":
      // (Open in ▸ Change default…: Settings, at Click opens and where Talpy Chat shows a chat)
      if (!o.panes) return { ok: false, message: "" };
      await o.panes.showOpensInSetting();
      break;
    case "place":
      await o.actions.open(chat);
      break;
    case "terminal":
    case "claudeCode":
      // (Open in ▸ Terminal / Claude Code Panel: a running chat's own place, where it runs; one that isn't running reopens
      // there, whatever Click opens says)
      if (act.act === "claudeCode" && chat.pid == null) await o.actions.openInClaudeCode(chat);
      else await o.actions.open(chat, true, act.act === "terminal");
      break;
    case "goOn":
      return outcome(await o.queueContinue(chat, false));
    case "rename":
      if (o.panes && !o.actions.demoOnly()) await o.panes.rename(chat);
      break;
    case "share":
      await o.actions.share(chat);
      break;
    case "moveAccount":
      await o.actions.moveAccount(chat);
      break;
    case "keepOnly":
      await o.actions.keepOnly(chat);
      break;
    case "continueWith":
      await o.actions.continueWith(chat);
      break;
    case "moveToClaudeCode":
      await o.actions.moveToClaudeCode(chat);
      break;
    case "remoteControl":
      return outcome(await o.actions.remoteControl(chat, act.on));
    case "pickMode":
      return outcome(await o.actions.pickMode(chat));
    case "stop":
      await o.actions.stop(chat);
      break;
    case "hide": {
      // (a row of Claude's: hidden; a chat you'd put aside, hidden: its hold goes too. One listed only because Talpy Chat
      // has it open (Not running: no row of Claude's) has nothing to hide: it goes off the list as its Talpy Chat closes)
      const row = rowOf(o.dash, chat);
      // (another agent's that asks or works by now: it would only lose its Talpy Chat)
      if (row && isAcp(row.profileDir as AgentId) && !canHide(row)) return { ok: false, message: `${row.name} ${row.state === "waiting" ? "needs you" : "is at work"}: it can be hidden once it's idle.` };
      if (row) {
        await o.actions.dismiss(chat);
        if (row.held) await o.actions.hold(chat, null);
      }
      // (its Talpy Chat closes too: what the dashboard lists and what's open stay one)
      o.panes?.close(chat);
      break;
    }
    case "hold":
      return holdAct(o, chat, act.hold);
  }
  return { ok: true, message: "" };
}

// The chat's row as the core has it now (this computer's or its host's), by its row's key, else by its chat: an agent's
// among its own agent's rows, a Claude chat's among Claude's (a claude-acp chat has its Claude chat's id)
function rowOf(dash: Dashboard, chat: ChatRef): Session | null {
  const sessions = (machineStatus(dash.state(), chat.host)?.groups ?? []).flatMap((g) => g.sessions ?? []);
  const id = chat.chatId || chat.sessionId;
  const agent = isAcp(chat.profileDir as AgentId);
  const mine = (s: Session) => (agent ? s.profileDir === chat.profileDir : !isAcp(s.profileDir as AgentId));
  return sessions.find((s) => s.key === chat.key) ?? sessions.find((s) => (s.chatId || s.sessionId) === id && mine(s)) ?? null;
}

// Mark as done, Snooze (for how long) or back (none), for a chat that waits for you as the core sees it now: what it had
// said then goes with it (holdSaid, its ask: holdAsk), so a change shows (holds.ts)
const NOT_WAITING = "It doesn't wait for you now: nothing to put aside.";
async function holdAct(o: ChatActDeps, chat: ChatRef, hold: "done" | SnoozeFor | "none"): Promise<ActResult> {
  if (hold === "none") return outcome(await o.actions.hold(chat, null));
  const s = rowOf(o.dash, chat);
  if (!s || s.state !== "waiting") {
    o.dash.setActionError(NOT_WAITING);
    return { ok: false, message: NOT_WAITING };
  }
  return outcome(await o.actions.hold(chat, {
    kind: hold === "done" ? "done" : "snooze", until: hold === "done" ? null : snoozeUntil(hold, new Date()),
    said: holdSaid(s), ask: holdAsk(s.permission),
  }));
}
