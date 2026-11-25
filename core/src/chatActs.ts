// What each act of the chat menu does (shared/chatMenu.ts): the action the chat's row button ran before its menu took
// it, for the chat as the core knows it (its id and host, its commands from the core's own state). The same for a
// dashboard row's chatAct (DashboardPages) and Talpy Chat's header (ChatPanes' pane), and for VS Code and the app.

import type { Actions } from "./actions";
import type { ChatPanes } from "./chatPanes";
import type { Dashboard } from "./dashboard";
import type { ChatAct } from "./shared/chatMenu";
import { goOnAt, machineStatus, queuedChat } from "./shared/model";
import type { ChatRef, RecentChat, ViewState } from "./shared/types";

export interface ChatActDeps { actions: Actions; panes: ChatPanes | undefined; dash: Dashboard; queueContinue(chat: ChatRef, keep: boolean): void }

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
export function queueGoOn(dash: Dashboard, actions: Actions, chat: ChatRef, keep: boolean): void {
  const found = queueContinueOf(dash.state(), chat, (host, key) => dash.moreRecentChat(host, key));
  if (found?.at) void actions.queueContinue(chat, found.at, found.account, keep);
  else dash.setActionError("Couldn't queue it: that chat isn't listed any more, or no usage limit stops it now.");
}

// A usage limit stopped it and nothing is queued to go on with it: its Keep going queues the go-on and keeps going
// after (as the row's Keep going beside Go on at)
function atLimit(dash: Dashboard, chat: ChatRef): boolean {
  const state = dash.state();
  if (queuedChat(state.status, chat.chatId || chat.sessionId, chat.host)) return false;
  return !!queueContinueOf(state, chat, (host, key) => dash.moreRecentChat(host, key))?.at;
}

// The act, for chat (as the core found it: never one a page made up)
export async function runChatAct(o: ChatActDeps, chat: ChatRef, act: ChatAct): Promise<void> {
  switch (act.act) {
    case "color":
      return o.actions.mark(chat, { color: act.color });
    case "notify":
      return o.actions.mark(chat, { notify: act.on });
    case "star":
      return o.actions.star("chats", chat.chatId || chat.sessionId, chat.host, act.on);
    case "keepGoing":
      if (act.on && atLimit(o.dash, chat)) return o.queueContinue(chat, true);
      return o.actions.keepGoing(chat, act.on); // (an SSH host's too: kept here)
    case "window":
      // (Talpy Chat: its own window in the app, its tab in VS Code; a made-up chat has none)
      if (o.panes && !o.actions.demoOnly()) o.panes.open(chat, "chat");
      return;
    case "place":
      return o.actions.open(chat);
    case "goOn":
      return o.queueContinue(chat, false);
    case "rename":
      if (o.panes && !o.actions.demoOnly()) return o.panes.rename(chat);
      return;
    case "share":
      return o.actions.share(chat);
    case "moveAccount":
      return o.actions.moveAccount(chat);
    case "moveToClaudeCode":
      return o.actions.moveToClaudeCode(chat);
    case "remoteControl":
      await o.actions.remoteControl(chat, act.on);
      return;
    case "stop":
      return o.actions.stop(chat);
    case "hide":
      return o.actions.dismiss(chat);
  }
}
