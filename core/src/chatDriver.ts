// Talpy Chat's write side for a chat that isn't Claude Code's: what sends your message to it, stops its turn, answers
// what it asks, sets one of its settings and fills its box's / list. ChatPanes asks its drivers for a chat's first
// (ChatDrivers.of); none, a Claude chat: its own pane.py paths, as they are. Another coding agent's driver
// (agents/acp/driver.ts, over the agents' host) is loaded as the first of its chats is driven, so a window that uses
// only Claude Code never loads it.

import type { Offers, SendHow, SendResult } from "./shared/pane";
import type { Answers, AskShown, ChatRef, Decision } from "./shared/types";

// A picture in your message: its type and its bytes, base64
export interface Picture {
  mime: string;
  data: string;
}

export interface ChatDriver {
  // how: as Talpy Chat sends it ("auto", "enter": the way the chat takes a message; Claude's others: refused)
  send(chat: ChatRef, text: string, pictures: Picture[], how?: SendHow): Promise<SendResult>;
  interrupt(chat: ChatRef): Promise<{ ok: boolean; message: string }>;
  // shown: the prompt answered, which must be the one it asks now (changed: it asks another now)
  answer(chat: ChatRef, decision: Decision, shown: AskShown | null, answers?: Answers): Promise<{ ok: boolean; message: string; changed?: boolean }>;
  setOption(chat: ChatRef, id: string, value: string | boolean): Promise<{ ok: boolean; message: string }>;
  offers(chat: ChatRef): Offers;
}

// The drivers of the chats that aren't Claude's, each for the chats its test takes (the first one that does)
export class ChatDrivers {
  private readonly list: { test: (chat: ChatRef) => boolean; driver: ChatDriver }[] = [];

  register(test: (chat: ChatRef) => boolean, d: ChatDriver): void {
    this.list.push({ test, driver: d });
  }

  of(chat: ChatRef): ChatDriver | undefined {
    for (const x of this.list) if (x.test(chat)) return x.driver;
    return undefined;
  }
}
