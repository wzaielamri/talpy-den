// The words that name the client (core/src/clientWords.ts): VS Code's are today's, word for word, and the app's
// never name VS Code as where you are (what VS Code is to the app, a program it hands to, isn't in them).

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
  });
  assert.equal(wordsFor(new FakeHost({ client: "vscode" })), CLIENT_WORDS.vscode);
});

test("the app's words never say VS Code", () => {
  const app = wordsFor(new FakeHost({ client: "app" }));
  assert.deepEqual(app, { window: "Talpy Den", claude: "plain claude", name: "Talpy Den", starters: "Talpy Den" });
  assert.deepEqual(Object.keys(app), Object.keys(CLIENT_WORDS.vscode), "a word for each of VS Code's");
  for (const [key, word] of Object.entries(app)) assert.doesNotMatch(word, /VS\s*Code/, key);
});
