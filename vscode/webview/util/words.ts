// The pages' words that name the client, by shell (util/shell.ts), and what only VS Code has (its status bar, its
// editor tabs, its terminals): VS Code's are today's, word for word, and the app's never name VS Code as where you
// are (a host's memory or plan names it as the program it's handed to) nor what only VS Code has. What VS Code is
// to both, a program a chat or a comparison is handed to, stays in the pages as it is (vscode/test/words.test.ts
// lists those). The core's words are core/src/clientWords.ts's.

import type { Shell } from "./shell";

export type WordKey =
  | "settingsTitle" // the header's Settings button: where the settings are
  | "thisWindow" // a host's "this window" tag: the window connected to it
  | "defaultTip" // the Default tag of this computer's account
  | "defaultChange" // and how it's changed
  | "defaultChangeHost" // an SSH host's: how it's changed ({host})
  | "memoryOnHost" // a memory of an SSH host this window isn't connected to ({host})
  | "editHere" // where a plan's or a memory's file opens to change it ("Its file …")
  | "editOnHost" // the same, an SSH host's this window isn't connected to ({host}; VS Code offers no edit for one)
  | "typedIn" // where plan feedback is typed in for you
  | "interruptWhere" // where a chat can be interrupted as with Ctrl+C
  | "openPicture" // where a picture opens (yours, or one a chat made)
  | "openVideo" // where a video a chat made opens
  | "videoSound" // under a video with sound: what the player here can't play of it ("": it plays it)
  | "openPlan" // where a plan a chat made opens
  | "dropFiles" // files dropped on a chat that can't be named by their paths
  | "keysNote" // under Talpy Chat's keys: where other keys are picked ("": nowhere)
  | "newChatPlaceholder" // a new chat's box: what goes in it (a drop from VS Code's Explorer needs Shift; a file manager's doesn't)
  | "replyPlaceholder" // a chat's reply box
  | "attachTip" // the attach button's: where files can be dropped too
  // another coding agent's chat ({agent}: its name): its reply box, and its attach button's; Files: one that takes no
  // pictures (a file is named in your message)
  | "agentReplyPlaceholder"
  | "agentReplyPlaceholderFiles"
  | "agentAttachTip"
  | "agentAttachTipFiles";

const WORDS: Record<Shell, Record<WordKey, string>> = {
  vscode: {
    settingsTitle: "Settings\nTalpy Den's settings, in VS Code's Settings editor.",
    thisWindow: "this VS Code window",
    defaultTip: "The default account: listed first, its usage is in the status bar, and VS Code's Claude and plain claude run on it.",
    defaultChange: " Change it with Claude Accounts → Make Default, or with the link in the hover of Talpy Den's item in the status bar.",
    defaultChangeHost: " Change it with Claude Accounts → Make Default, or with the link in the hover of Talpy Den's item in the status bar (in a VS Code window connected to {host}).",
    memoryOnHost: "Open it from a VS Code window connected to {host}.",
    editHere: "opens in an editor tab",
    editOnHost: "opens in an editor tab",
    typedIn: "In one of this window's terminals, or in tmux, it's typed in for you.",
    interruptWhere: "where it runs in a terminal of this window, or in tmux",
    openPicture: "In VS Code's image viewer",
    openVideo: "In your video player",
    videoSound: "VS Code plays most videos without their sound: Open plays it in your video player.",
    openPlan: "In VS Code's editor",
    dropFiles: "Drop files from VS Code's Explorer (hold Shift) to name them; pictures can come from anywhere",
    keysNote: "Each is a command, “Talpy Chat: …”: pick other keys for them in Keyboard Shortcuts.",
    newChatPlaceholder: "What should Claude do? (Enter starts the chat, Shift+Enter: new line; Ctrl+V or drop with Shift: a picture or a file too)",
    replyPlaceholder: "Reply to Claude… (Enter sends, Shift+Enter: new line; Ctrl+V or drop with Shift: a picture or a file too; ?: the keys)",
    attachTip: "Attach files: a picture goes in as one, another file is named for Claude to read. You can drop them on the tab too (hold Shift from the Explorer).",
    agentReplyPlaceholder: "Reply to {agent}… (Enter sends, Shift+Enter: new line; Ctrl+V or drop with Shift: a picture or a file too; ?: the keys)",
    agentReplyPlaceholderFiles: "Reply to {agent}… (Enter sends, Shift+Enter: new line; drop with Shift: a file too; ?: the keys)",
    agentAttachTip: "Attach files: a picture goes in as one, another file is named for {agent} to read. You can drop them on the tab too (hold Shift from the Explorer).",
    agentAttachTipFiles: "Attach files: each is named in your message for {agent} to read. You can drop them on the tab too (hold Shift from the Explorer).",
  },
  // (Plasma's words where it has them: "In your picture viewer", "In the app for it", "in your text editor (VS Code,
  // if the settings open plans there)"; no status bar, no editor tabs, no terminal of its own: a chat's terminal is
  // the desktop's, which takes no text from Talpy Den)
  app: {
    settingsTitle: "Settings\nTalpy Den's settings, on its settings page.",
    thisWindow: "this window",
    defaultTip: "The default account: listed first, and plain claude runs on it.",
    defaultChange: " Change it with Claude Accounts → Make Default.",
    defaultChangeHost: " Change it with Claude Accounts → Make Default.",
    memoryOnHost: "Click to open it in VS Code, connected to {host}.",
    editHere: "opens in your text editor (VS Code, if the settings open plans there)",
    editOnHost: "opens in VS Code, connected to {host}",
    typedIn: "In tmux, it's typed in for you.",
    interruptWhere: "where it runs in tmux",
    openPicture: "In your picture viewer",
    openVideo: "In your video player",
    videoSound: "",
    openPlan: "In the app for it",
    dropFiles: "Pick files with + to name them; pictures can come from anywhere",
    keysNote: "",
    newChatPlaceholder: "What should Claude do? (Enter starts the chat, Shift+Enter: new line; Ctrl+V or drop: a picture or a file too)",
    replyPlaceholder: "Reply to Claude… (Enter sends, Shift+Enter: new line; Ctrl+V or drop: a picture or a file too; ?: the keys)",
    attachTip: "Attach files: a picture goes in as one, another file is named for Claude to read. You can drop them on the chat too.",
    agentReplyPlaceholder: "Reply to {agent}… (Enter sends, Shift+Enter: new line; Ctrl+V or drop: a picture or a file too; ?: the keys)",
    agentReplyPlaceholderFiles: "Reply to {agent}… (Enter sends, Shift+Enter: new line; drop: a file too; ?: the keys)",
    agentAttachTip: "Attach files: a picture goes in as one, another file is named for {agent} to read. You can drop them on the chat too.",
    agentAttachTipFiles: "Attach files: each is named in your message for {agent} to read. You can drop them on the chat too.",
  },
};

export function words(shell: Shell): Readonly<Record<WordKey, string>> {
  return WORDS[shell];
}

// A word with a host in it: {host}, its name as the page shows it
export function fill(word: string, host: string): string {
  return word.replace("{host}", () => host);
}
// A word with another coding agent in it: {agent}, its name
export function fillAgent(word: string, agent: string): string {
  return word.replace("{agent}", () => agent);
}
