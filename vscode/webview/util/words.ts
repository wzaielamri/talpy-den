// The pages' words that name the client, by shell (util/shell.ts): VS Code's are today's, word for word, and the
// app's never name VS Code as where you are (a host's memory names it as the program it's handed to). What VS
// Code is to both, a program a chat or a comparison is handed to, stays in the pages as it is
// (vscode/test/words.test.ts lists those). The core's words are core/src/clientWords.ts's.

import type { Shell } from "./shell";

export type WordKey =
  | "settingsTitle" // the header's Settings button: where the settings are
  | "thisWindow" // a host's "this window" tag: the window connected to it
  | "defaultTip" // the Default tag of this computer's account
  | "defaultChangeHost" // and of an SSH host's: how it's changed ({host})
  | "memoryOnHost" // a memory of an SSH host this window isn't connected to ({host})
  | "openPicture" // where a picture opens (yours, or one a chat made)
  | "openPlan" // where a plan a chat made opens
  | "dropFiles" // files dropped on a chat that can't be named by their paths
  | "keysNote"; // under Talpy Chat's keys: where other keys are picked ("": nowhere)

const WORDS: Record<Shell, Record<WordKey, string>> = {
  vscode: {
    settingsTitle: "Settings\nTalpy Den's settings, in VS Code's Settings editor.",
    thisWindow: "this VS Code window",
    defaultTip: "The default account: listed first, its usage is in the status bar, and VS Code's Claude and plain claude run on it.",
    defaultChangeHost: " Change it with Claude Accounts → Make Default, or with the link in the hover of Talpy Den's item in the status bar (in a VS Code window connected to {host}).",
    memoryOnHost: "Open it from a VS Code window connected to {host}.",
    openPicture: "In VS Code's image viewer",
    openPlan: "In VS Code's editor",
    dropFiles: "Drop files from VS Code's Explorer (hold Shift) to name them; pictures can come from anywhere",
    keysNote: "Each is a command, “Talpy Chat: …”: pick other keys for them in Keyboard Shortcuts.",
  },
  // (Plasma's words where it has them: "In your picture viewer", "In the app for it")
  app: {
    settingsTitle: "Settings\nTalpy Den's settings, on its settings page.",
    thisWindow: "this window",
    defaultTip: "The default account: listed first, its usage is in the status bar, and plain claude runs on it.",
    defaultChangeHost: " Change it with Claude Accounts → Make Default.",
    memoryOnHost: "Click to open it in VS Code, connected to {host}.",
    openPicture: "In your picture viewer",
    openPlan: "In the app for it",
    dropFiles: "Pick files with + to name them; pictures can come from anywhere",
    keysNote: "",
  },
};

export function words(shell: Shell): Readonly<Record<WordKey, string>> {
  return WORDS[shell];
}

// A word with a host in it: {host}, its name as the page shows it
export function fill(word: string, host: string): string {
  return word.replace("{host}", () => host);
}
