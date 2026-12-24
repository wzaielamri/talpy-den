// The contract between the webview's UI (webview/components) and the pets
// (webview/pets). The UI owns the layout and the data; the pets own their
// stages: the hero (big Talpy with the headline and counts) and one stage per
// account (a pet per chat). Ported from the widget's PetStrip.qml + Pet.qml.

import type { UsageWarning } from "../../../core/src/shared/model";
import type { ChatRef, Counts, GameName, ScoredGame, Session, TalpyLevel } from "../../../core/src/shared/types";

// A chat that may get a pet on its account's stage
export interface StageChat {
  key: string; // petKeyOf(session, host): stays the same while the chat's row changes
  session: Session;
  host?: string;
  order: number; // its place in the account's list: the pets stand in that order, left to right
}

export interface HeroInput {
  mood: string; // heroMood(): error | loading | needs | agents | working | idle | done
  headline: string; // headlineText()
  counts: Counts;
  highUsage: UsageWarning[]; // the plan windows nearly used up ("Claude (work): 95% of the 5-hour limit used"); each said once
  contextFullText: string; // "fix parser: context 91% full" or ""; said now and then
  maxFiveHour: number; // highest 5-hour usage %: at 100 the hero is out of steam
  agentsRunning: number; // agentsRunning(): the subagents at work (mood agents: "Juggling 3 agents!")
  waiting: ChatRef | null; // the chat that needs you (clicking the headline opens it)
  waitingState?: string; // its state ("Waiting · 3m"), for the headline's tooltip
}

export interface AccountInput {
  chats: StageChat[]; // sorted: waiting, working, idle, done (then list order)
  maxPets: number; // talpyDen.chatPets
  fiveHour: number; // this account's 5-hour usage %, for alerts
}

export interface StageCallbacks {
  open(chat: ChatRef): void; // a pet, its name tag or the hero's headline was clicked
  // An account's stage: how many pets stand on it now (one whose chat left
  // counts until it has waved and dug away)
  petsChanged?(count: number): void;
  // A scored game (Talpy's Run, Deep Dig) went further than its best (metres), to keep
  saveBest?(game: ScoredGame, meters: number): void;
}

export interface PetStage {
  update(input: HeroInput | AccountInput): void;
  // Run the stage's animations only while shown (view visible, stage on screen)
  setLive(live: boolean): void;
  destroy(): void;
  // The hero's: where the UI puts its ticker, under the counts
  tickerSlot?(): HTMLElement | null;
}

export interface PetsModule {
  createHeroStage(el: HTMLElement, cb: StageCallbacks): PetStage;
  createAccountStage(el: HTMLElement, stageKey: string, cb: StageCallbacks): PetStage;
  // A host or UI event: the chat's own pet reacts, else the hero ("" = hero)
  dispatchPetEvent(kind: string, text: string, key: string): void;
  // A chat's color (for the bar next to its row), its pet's when it has one; "" with no pets shown
  petColor(key: string): string;
  // Whether the chat has a pet of its own on a stage (more chats than pets: talpyDen.chatPets)
  hasPet(key: string): boolean;
  // Called whenever the chats' colors change, or which of them have a pet, so rows can repaint
  onColorsChanged(listener: () => void): () => void;
  // Light or dark theme changed (body.vscode-dark / vscode-light / vscode-high-contrast)
  setDark(dark: boolean): void;
  // How lively Talpy is (talpyDen.talpyLevel): playful; quiet, the pets only show what the chats do; still, nothing
  // moves and nothing is drawn while nothing changes, a pet's look alone following its chat
  setLevel(level: TalpyLevel): void;
  // Play with Talpy: a game with the hero (now, or once his stage shows), by
  // name or (none) either
  play(game?: GameName): void;
  // A scored game's best so far (metres), as the extension keeps it
  setBest(game: ScoredGame, best: number): void;
}
