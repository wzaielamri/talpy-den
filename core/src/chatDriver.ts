// Talpy Chat's write side for a chat that isn't Claude Code's: what sends your message to it, stops its turn, answers
// what it asks, sets one of its settings, fills its box's / list and keeps what waits for its turn's end. ChatPanes asks
// its drivers for a chat's first (ChatDrivers.of); none, a Claude chat: its own pane.py paths, as they are. Another
// coding agent's driver (agents/acp/driver.ts, over the agents' host) is loaded as the first of its chats is driven, so
// a window that uses only Claude Code never loads it.

import type { Disposable } from "./events";
import type { Offers, SendHow, SendResult } from "./shared/pane";
import type { Answers, AskShown, ChatRef, Decision } from "./shared/types";

// Stop on a chat that isn't working now: Claude's words (talpy_den.py's too), an agent's the same
export const NOTHING_TO_STOP = "It isn't working anymore, so there's nothing to stop";

// A picture in your message: its type and its bytes, base64
export interface Picture {
  mime: string;
  data: string;
}

// A file your message names, as its agent may read it: its address (file://) and its name
export interface FileLink {
  uri: string;
  name: string;
}

export interface ChatDriver {
  // The agent's name ("Gemini CLI"), for what Talpy Chat says of it
  name(chat: ChatRef): string;
  // Whether a message with pictures can go (false: its agent said it takes none), asked before they're read
  takesPictures(chat: ChatRef): boolean;
  // The folder the chat is in, on its machine ("": not known)
  folder(chat: ChatRef): string;
  // how: as Talpy Chat sends it ("auto", "enter": the way the chat takes a message; Claude's others: refused). draft:
  // what you wrote (pictures as the box has them), handed back should it not go; files: the ones it names
  send(chat: ChatRef, text: string, pictures: Picture[], o?: { how?: SendHow; draft?: string; files?: FileLink[] }): Promise<SendResult>;
  interrupt(chat: ChatRef): Promise<{ ok: boolean; message: string }>;
  // Its turn stopped, and the oldest of the messages waiting sent as it ends (never taken out of the queue meanwhile)
  stopAndSend(chat: ChatRef): Promise<{ ok: boolean; message: string }>;
  // shown: the prompt answered, which must be the one it asks now (changed: it asks another now). rejected: the answer
  // said no (a reject choice, a form declined, a link cancelled)
  answer(chat: ChatRef, decision: Decision, shown: AskShown | null, answers?: Answers): Promise<{ ok: boolean; message: string; changed?: boolean; rejected?: boolean }>;
  setOption(chat: ChatRef, id: string, value: string | boolean): Promise<{ ok: boolean; message: string }>;
  // What its box offers of the chat's own, in memory: its agent's / commands and your messages in it, no files (ChatPanes
  // adds its folder's)
  offers(chat: ChatRef): Offers;
  // Your messages waiting for its turn to end, oldest first, as they go
  queued(chat: ChatRef): string[];
  // Each one waiting, and each one handed back, taken back: as you wrote them, oldest first
  unqueue(chat: ChatRef): string[];
  // The ones handed back (they won't go: a Stop, a failed turn, the agent's end), taken: as you wrote them
  handedBack(chat: ChatRef): string[];
  // A send's message that didn't go, as you wrote it, whose page went meanwhile: kept as one handed back, for the box
  keepBack(chat: ChatRef, draft: string): void;
  // fn, as what waits or was handed back changes, till disposed
  onQueue(chat: ChatRef, fn: () => void): Disposable;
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
