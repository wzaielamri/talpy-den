// One quick input at a time on a page, as VS Code's (its QuickInputController shows one, a new one taking the place of
// the one shown): the host's pick or input box (components/DialogLayer.tsx) and the app's command menu
// (components/CommandMenu.tsx). Each says when it shows; so does a modal of the host's, which is over everything (VS
// Code's .monaco-dialog-modal-block, z-index 2575, over its quick input's 2550). The other gives way: the command menu
// closes, the host's pick is dismissed (util/dialogState.ts giveWay). The final review's 4b Important 1.

import { createStore } from "./store";

export type QuickInputBy = "host" | "commands";
export const quickInputShown = createStore<{ by: QuickInputBy; n: number } | null>(null);
let shownCount = 0;

export function quickInputOpened(by: QuickInputBy): void {
  quickInputShown.set({ by, n: ++shownCount });
}
