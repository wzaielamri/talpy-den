// The words that name the client (core/src/clientWords.ts): VS Code's are today's, word for word, and the app's
// never name VS Code as where you are, nor its status bar (what VS Code is to the app, a program it hands to or that
// hides an account too, is said only where it's that).

import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_WORDS, wordsFor } from "../src/clientWords";
import { FakeHost } from "./fakeHost";

test("VS Code's words are today's", () => {
  assert.deepEqual(wordsFor(new FakeHost()), {
    window: "this VS Code window",
    claude: "VS Code's Claude",
    name: "VS Code",
    starters: "VS Code or Talpy Den",
    usage: ", its usage in the status bar",
    usageShows: " and its usage shows in the status bar",
    hiddenFrom: "the view, the status bar and the accounts a chat can move to (in the Plasma widget and GNOME too)",
  });
  assert.equal(wordsFor(new FakeHost({ client: "vscode" })), CLIENT_WORDS.vscode);
});

test("the app's words never say VS Code", () => {
  const app = wordsFor(new FakeHost({ client: "app" }));
  assert.deepEqual(Object.keys(app), Object.keys(CLIENT_WORDS.vscode), "a word for each of VS Code's");
  // (hiddenFrom names VS Code as one of the programs that leave a hidden account out too)
  assert.equal(app.hiddenFrom, "the view and the accounts a chat can move to (in VS Code, the Plasma widget and GNOME too)");
  const { hiddenFrom: _, ...rest } = app;
  assert.deepEqual(rest, { window: "Talpy Den", claude: "plain claude", name: "Talpy Den", starters: "Talpy Den", usage: "", usageShows: "" });
  for (const [key, word] of Object.entries(app)) assert.doesNotMatch(word, /status bar|VS Code window|VS Code's/, key);
});
