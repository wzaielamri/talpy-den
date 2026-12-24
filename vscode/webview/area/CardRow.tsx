// A chat area card's row (the dashboard's own row for that chat): the dashboard's
// SessionRow, else its RecentLine (where "card": its ⋯ and the one button its state calls for, as on the dashboard),
// from the page's newest state and live views (rowOf on newestState: current in every view, the area alone too, where
// the dashboard is held). With no list showing the chat now (one no account lists: an older chat no list keeps), its
// own line from what its chat says (PaneChat), in the same row (SessionRow's RowShell): its name, colour, state and the
// time its state gives, Stop while it works (asking first, as the row's: the menu's act), its ⋯ (posted on the tile's
// channel). Its own component: a state that comes draws this row, not its chat's view; nothing in it moves (a row has
// no Talpy, no blinking dot). While nobody sees its tile (tileSeen: the dashboard alone, another maximized, its window
// hidden or locked) it draws no newer state nor live view: the newest are drawn once it's seen again.

import { useEffect, useMemo, useState } from "preact/hooks";
import type { ChatAct } from "../../../core/src/shared/chatMenu";
import { rowOf } from "../../../core/src/shared/area";
import { shownColor } from "../../../core/src/shared/chatColors";
import type { ChatChannel } from "../chat/scope";
import { ViewContext } from "../components/context";
import { RecentLine, reopenOf } from "../components/RecentLine";
import { RowShell, SessionRow, stateClass } from "../components/SessionRow";
import { createStore, type Store, useStore } from "../util/store";
import { LiveViewsContext } from "../util/stores";
import { newestLive, newestState } from "./areaStore";
import { tileChat, tileSeen } from "./tiles";

// A store's value, followed only while on (seen); off, the one it had then
function useStoreWhile<T>(store: Store<T>, on: boolean): T {
  const [kept, keep] = useState<{ value: T }>({ value: store.get() });
  useEffect(() => {
    if (!on) return undefined;
    keep({ value: store.get() });
    return store.subscribe(() => keep({ value: store.get() }));
  }, [store, on]);
  return on ? store.get() : kept.value;
}

export function CardRow({ tileKey, channel }: { tileKey: string; channel: ChatChannel }) {
  const seen = useStore(tileSeen(tileKey));
  const state = useStoreWhile(newestState, seen);
  // (its row's live views, the newest while it's seen: a store of its own, as LiveViewsContext takes one)
  const live = useMemo(() => createStore(newestLive.get()), []);
  useEffect(() => {
    if (!seen) return undefined;
    live.set(newestLive.get());
    return newestLive.subscribe(() => live.set(newestLive.get()));
  }, [seen]);
  const chat = useStore(tileChat(tileKey)); // (held by tiles.ts while it isn't seen)
  const found = state ? rowOf(state, tileKey) : null;
  if (state && found) {
    return (
      <ViewContext.Provider value={state}>
        <LiveViewsContext.Provider value={live}>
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
      <RowShell tone={chat.notRunning ? "st-not-running" : stateClass(chat.shown ?? chat.state, chat.reason ?? "")} menu={menu} color={shownColor(chat.menu?.color ?? null)}
        stop={stop && chat.state === "working" ? { label: stop, onClick: () => channel.post({ type: "chatAct", act: { act: "stop" } }) } : null}>
        <div class="session-line">
          <span class="session-name">{chat.name}</span>
          <span class="state-text" title={said}>{said}</span>
        </div>
      </RowShell>
    </div>
  );
}
