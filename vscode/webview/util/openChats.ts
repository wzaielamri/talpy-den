// The chats Talpy Chat has open (the state's open: its windows, its tabs, the side bar's, the chat area's tiles) and the
// one of them you're in (the core's inChat: the one that had the keyboard last, while it's on screen), marked on their
// rows, their Focus lines and their lines on the Projects tab: framed, the one you're in filled too (styles.css
// [data-chat-open]). The one you're in is told by itself: as you go from chat to chat only its row and the one before are
// drawn anew.

import { useEffect, useState } from "preact/hooks";
import { chatIdKey, isChatOf, placeKeyOf } from "../../../core/src/shared/model";
import type { OpenChat, Session } from "../../../core/src/shared/types";
import { useView } from "../components/context";
import { createStore } from "./store";

export type OpenMark = "in" | "open" | null;
type Row = Pick<Session, "sessionId" | "profileDir"> & Partial<Pick<Session, "chatId" | "movedFrom">>;

// The chat you're in, by its placeKeyOf; null: none
export const inChat = createStore<string | null>(null);

export function openMarkOf(open: readonly OpenChat[] | undefined, at: string | null, s: Row, host?: string): OpenMark {
  const o = open?.find((x) => (x.host || "") === (host || "") && isChatOf(s, chatIdKey(x.profileDir, x.chatId)));
  return !o ? null : placeKeyOf(o.host, o.profileDir, o.chatId) === at ? "in" : "open";
}

// ... for a row, drawn anew as its own mark changes (s null: a card's row, which has none)
export function useOpenMark(s: Row | null, host?: string): OpenMark {
  const { open } = useView();
  const mark = (): OpenMark => (s ? openMarkOf(open, inChat.get(), s, host) : null);
  const [, bump] = useState(0);
  const now = mark();
  useEffect(() => {
    if (!now) return undefined;
    const check = () => void (mark() !== now && bump((n) => n + 1));
    check(); // (it may have changed between this render and subscribing)
    return inChat.subscribe(check);
  });
  return now;
}

// (a row's or a line's attribute; its button's aria-current, which says it to a reader)
export const openAttr = (mark: OpenMark): { "data-chat-open"?: "in" | "open" } => (mark ? { "data-chat-open": mark } : {});
export const openCurrent = (mark: OpenMark): "true" | undefined => (mark === "in" ? "true" : undefined);
// ... and its tooltip's line
export const openTip = (mark: OpenMark): string => (mark === "in" ? "\nThis is the chat you're in." : mark ? "\nIt's open in Talpy Chat." : "");
