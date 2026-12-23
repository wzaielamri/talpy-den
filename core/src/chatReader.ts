// What Talpy Chat's panes (chatPanes.ts) ask of a chat's read, whoever's chat it is: ChatRead reads Claude's (pane.py),
// AcpRead another coding agent's (agents/acp/read.ts, from the ACP host's chat in memory). One read per chat, shared by
// every place that shows it (its window's pane, its tile's); each method as ChatRead has it.

import type { Disposable } from "./events";
import type { madeOf, ReviewAnswer } from "./shared/pane";

// A place that shows the chat (a Pane: its window's, its tile's)
export interface ReadPlace {
  readonly visible: boolean; // (its surface shows it, and it isn't closed)
  readonly reading: boolean; // (its page listens, and it has a chat to read: not a new one that hasn't started)
  readonly profileDir: string;
  readonly startedAt: number; // (a new chat it started: its transcript may not be there for a moment)
  show(answer: Record<string, any>): void; // the conversation, to its page
  away(away: unknown): void; // what the chat did meanwhile, to its page
}

export interface ChatReader extends Disposable {
  readonly empty: boolean; // (no place has it: ChatPanes ends it)
  readonly made: ReturnType<typeof madeOf>; // (the files and Read steps the conversation shows as made: all a page may unfold)
  join(place: ReadPlace): void;
  leave(place: ReadPlace): void;
  placeReady(place: ReadPlace): void;
  viewChanged(place?: ReadPlace): void;
  more(place: ReadPlace): Promise<void>; // Show Earlier
  later(place: ReadPlace): Promise<void>; // Show Later (the past view's)
  reach(place: ReadPlace, key: string): Promise<void>; // a bookmark further back than shown
  latest(place: ReadPlace): Promise<void>; // back at the newest
  sliceOf(key: string, above: number, below: number): Promise<Record<string, any>>; // the items around a message
  sent(chase: boolean): Promise<void>; // your message went
  readWhole(): Promise<void>; // read whole again
  load(): Promise<void>; // the conversation now
  loadWritten(): void; // an SSH host's watcher says the chat was written there
  // Its Review tab's answer, where the read has it (another agent's: its changes in memory); none: pane.py compares
  // Claude's files
  review?(): ReviewAnswer;
  // A message's whole text by its item's key (Copy on one shown cut), where the read has it (another agent's: in
  // memory; null: it isn't in the chat any more); none: pane.py reads Claude's transcript
  textOf?(key: string): string | null;
  // A picture it sent as its bytes, by its line's step (another agent's: in memory; null: not one it shows, or let go);
  // none: pane.py reads what Claude saw in its transcript
  picture?(step: string): { name: string; mime: string; data: string } | null;
  // Its chat being opened again (another agent's: chatPanes.ts agentOpen), what came of it once it's done: nothing
  // shown meanwhile, then the chat, or why it didn't open
  opening?(open: Promise<{ ok: boolean; message: string; final?: boolean }>): void;
  // (another agent's) the agents' host's key of the chat it reads
  readonly chatKey?: string;
}
