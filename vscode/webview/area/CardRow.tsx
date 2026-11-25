// A chat area card's row (Task 21; spec, "The card": "the dashboard's own row for that chat"): the dashboard's
// SessionRow, else its RecentLine (where "card": its ⋯ and the one button its state calls for, as on the dashboard),
// from the page's newest state and live views (rowOf on newestState: current in every view, the area alone too, where
// the dashboard is held). With no list showing the chat now (one no account lists: an older chat no list keeps), its
// own line from what its chat says (PaneChat), in the same row (SessionRow's RowShell): its name, colour, state and the
// time its state gives, Stop while it works (asking first, as the row's: the menu's act), its ⋯ (posted on the tile's
// channel). Its own component: a state that comes draws this row, not its chat's view; nothing in it moves (a row has
// no Talpy, no blinking dot)

import type { ChatAct } from "../../../core/src/shared/chatMenu";
import { rowOf } from "../../../core/src/shared/area";
import type { ChatChannel } from "../chat/scope";
import { ChatDot } from "../components/ChatMenu";
import { ViewContext } from "../components/context";
import { RecentLine, reopenOf } from "../components/RecentLine";
import { RowShell, SessionRow, stateClass } from "../components/SessionRow";
import { useStore } from "../util/store";
import { LiveViewsContext } from "../util/stores";
import { newestLive, newestState } from "./areaStore";
import { tileChat } from "./tiles";

export function CardRow({ tileKey, channel }: { tileKey: string; channel: ChatChannel }) {
  const state = useStore(newestState);
  const chat = useStore(tileChat(tileKey));
  const found = state ? rowOf(state, tileKey) : null;
  if (state && found) {
    return (
      <ViewContext.Provider value={state}>
        <LiveViewsContext.Provider value={newestLive}>
          {"session" in found ? (
            <div class="sessions card-row">
              <SessionRow session={found.session} group={found.group} host={found.host} showProfile={false} where="card" />
            </div>
          ) : (
            <ul class="recent-list card-row">
              <RecentLine chat={found.recent} group={found.group} how={reopenOf(state, found.group)} where="card" />
            </ul>
          )}
        </LiveViewsContext.Provider>
      </ViewContext.Provider>
    );
  }
  if (!chat) return null;
  const menu = chat.menu ? { facts: chat.menu, where: "card" as const, post: (act: ChatAct, id: number) => channel.post({ type: "chatAct", act, id }) } : null;
  const stop = chat.menu?.stop ?? null;
  const said = chat.stateText + (chat.ago ? ` · ${chat.ago}` : "");
  return (
    <div class="sessions card-row">
      <RowShell tone={stateClass(chat.state, chat.reason ?? "")} menu={menu}
        stop={stop && chat.state === "working" ? { label: stop, onClick: () => channel.post({ type: "chatAct", act: { act: "stop" } }) } : null}>
        <div class="session-line">
          <span class="session-name">{chat.name}</span>
          <ChatDot color={chat.menu?.color ?? null} />
          <span class="state-text" title={said}>{said}</span>
        </div>
      </RowShell>
    </div>
  );
}
