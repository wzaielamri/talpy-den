// Where VS Code's Talpy Chat page was (its box, its tab, its place in the conversation), kept as it changes: in its
// webview's state, which VS Code gives back to the page it loads anew (a tab moved into another window, the side bar
// shown again), and with its surface (src/chatPane.ts), for the page a move to the side bar or a tab loads (its config's
// kept). It starts where it was. The side bar's view is one webview for every chat opened there, and its state stays
// from one chat to the next: so the state names its chat, by each key that chat has had (a new chat gets its id as it
// starts, Claude moves a chat to a new one), and a page takes it only when it's its own chat's. It may be older than
// what the config brings, though: words typed in a tab and moved back to the side bar, whose state is still of before.
// So the state names the page as its surface loaded it, too: the same one loaded anew starts from its state, one a
// move loaded from its config. The app's windows never load their page anew.

import { placeKeyOf } from "../../../core/src/shared/model";
import { type PageKept, pageKeptOf } from "../../../core/src/shared/pane";
import type { ChatChannel } from "../chat/scope";

const KEYS_MAX = 8; // (a chat's keys, the newest)

interface Kept {
  chats: string[];
  load: string; // (the page it was kept by, as its surface loaded it: its config's load)
  kept: PageKept | null;
}

const keptOf = (state: unknown): Kept => {
  const s = (state ?? {}) as { chats?: unknown; load?: unknown; kept?: unknown };
  return { chats: Array.isArray(s.chats) ? s.chats.filter((k) => typeof k === "string") : [], load: typeof s.load === "string" ? s.load : "",
           kept: pageKeptOf(s.kept) };
};

// config: what the page starts with (its chat's key as it opened, which loading of it this is, and where it was in the
// place it moved from)
export function keeping(page: ChatChannel, api: { getState(): unknown; setState(state: unknown): void; postMessage(m: unknown): void },
                        config: { chat?: string; load?: string; kept?: unknown }): ChatChannel {
  const was = keptOf(api.getState());
  const mine = !!config.chat && was.chats.includes(config.chat);
  const [own, given] = [mine ? was.kept : null, pageKeptOf(config.kept)];
  const again = !!config.load && was.load === config.load;
  const now: Kept = { chats: mine ? was.chats : config.chat ? [config.chat] : [], load: config.load ?? "", kept: again ? own ?? given : given ?? own };
  const save = () => api.setState({ ...now });
  save(); // (another chat's words go from the state too)
  // (its chat's key now, as each "chat" message says it)
  page.listen((m) => {
    if (m.type !== "chat") return;
    const key = placeKeyOf(m.chat.host, m.chat.profileDir, m.chat.chatId);
    if (now.chats.includes(key)) return;
    now.chats = [...now.chats, key].slice(-KEYS_MAX);
    save();
  });
  return {
    ...page,
    kept: now.kept,
    keep(place) {
      now.kept = place;
      save();
      api.postMessage({ type: "keep", place });
    },
  };
}
