// The words that name the client a window is (HostServices.environment.client), in one place: what the core says
// of where you are and of what only VS Code has (its status bar), which VS Code says one way and the app another.
// VS Code's are today's, word for word (clientWords.test.ts); the app's never name VS Code as where you are, nor its
// status bar (hiddenFrom names VS Code as one of the programs that hide an account too). What VS Code is to the app,
// a program it hands a chat, a plan or a comparison to ("Open in VS Code", VS Code's changes view), isn't here: it's
// said the same in both (vscode/test/words.test.ts lists those). (A status item of the app's may bring the
// account's usage back into usage, usageShows and hiddenFrom.)

import type { HostServices } from "./host";
import type { ClientKind } from "./protocol/hello";

export interface ClientWords {
  window: string; // where you are: "this VS Code window" | "Talpy Den"
  claude: string; // the Claude the account switch moves: "VS Code's Claude" | "plain claude"
  name: string; // the client itself: "VS Code" | "Talpy Den"
  starters: string; // what starts a task queued for later once it's due ("as soon as … runs again")
  usage: string; // where the default account's usage shows, after "Listed first" ("": nowhere of the client's)
  usageShows: string; // the same, after "It's listed first"
  hiddenFrom: string; // where a hidden account is left out of, after "Out of"
}

export const CLIENT_WORDS: Readonly<Record<ClientKind, Readonly<ClientWords>>> = {
  vscode: {
    window: "this VS Code window", claude: "VS Code's Claude", name: "VS Code", starters: "VS Code or Talpy Den",
    usage: ", its usage in the status bar", usageShows: " and its usage shows in the status bar",
    hiddenFrom: "the view, the status bar and the accounts a chat can move to (in the Plasma widget and GNOME too)",
  },
  app: {
    window: "Talpy Den", claude: "plain claude", name: "Talpy Den", starters: "Talpy Den",
    usage: "", usageShows: "",
    hiddenFrom: "the view and the accounts a chat can move to (in VS Code, the Plasma widget and GNOME too)",
  },
};

export function wordsFor(host: Pick<HostServices, "environment">): Readonly<ClientWords> {
  return CLIENT_WORDS[host.environment.client] ?? CLIENT_WORDS.vscode;
}

// What an action says with the demo data on: its chats, accounts and hosts are made up, so nothing is done with them
export const DEMO_ONLY = "Demo mode: these chats are made up. Run “Talpy Den: Toggle Demo Data” to go back.";
// Whether that's so (said then)
export function demoOnly(dash: { readonly demo: boolean }, host: Pick<HostServices, "message">): boolean {
  if (dash.demo) void host.message("info", DEMO_ONLY);
  return dash.demo;
}

// A sentence that starts with a word of these ("plain claude runs on…"): its first letter a capital
export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
