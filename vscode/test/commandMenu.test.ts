// The app's command menu (webview/components/CommandMenu.tsx), through its pure part (webview/util/commandMenu.ts): VS
// Code's command palette, as VS Code 1.147 has it (vs/platform/quickinput/browser/commandsQuickAccess and
// vs/workbench/contrib/quickaccess/browser, read from its installed workbench): its words, "Category: Title" items,
// what matches what's typed (a part of the label as typed, else its words in order) and the letters that do, the
// recently used first, then by label, the commands that match only by their words under "similar commands", and the
// keys the app has for a command, as VS Code's keybinding label shows them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_COMMANDS } from "../../core/src/app/commands";
import {
  appKeyOf, commandLabel, commandRows, keyParts, MENU_WORDS, rankCommands, titleAndKey, wordFilter,
} from "../webview/util/commandMenu";
import { bindingMatches, bindingsOf } from "../vendor/keys.mjs";

const items = APP_COMMANDS.map((c) => ({ id: c.id, title: c.title, category: c.category }));
const labels = (rows: number[]) => rows.map((i) => commandLabel(items[i]));

test("VS Code's words: its placeholder, its headings, no match, Remove from Recently Used", () => {
  assert.deepEqual(MENU_WORDS, {
    placeholder: "Type the name of a command to run.",
    noResults: "No matching commands",
    recentlyUsed: "recently used",
    otherCommands: "other commands",
    similar: "similar commands",
    removeRecent: "Remove from Recently Used",
    title: "Show and Run Commands",
  });
  assert.equal(commandLabel({ title: "Refresh", category: "Talpy Den" }), "Talpy Den: Refresh");
});

test("ranks by the words typed, in the title or the category", () => {
  assert.deepEqual(labels(rankCommands(items, "show plans")), ["Talpy Den: Show Hidden Plans Again"], "the title's words, in order");
  assert.deepEqual(labels(rankCommands(items, "chat stop")), ["Talpy Chat: Stop What Claude Is Doing"], "the category's, then the title's");
  assert.equal(labels(rankCommands(items, "den refr"))[0], "Talpy Den: Refresh", "(then the similar ones: \"den\" is a word of theirs)");
  assert.deepEqual(labels(rankCommands(items, "  Usage Page ")), ["Talpy Den: Open Usage Page on claude.ai"], "as typed, trimmed, case aside");
  assert.deepEqual(labels(rankCommands(items, "toggle demo")), ["Talpy Den: Toggle Demo Data (for Screenshots)"]);
  assert.deepEqual(labels(rankCommands(items, "zzz")), []);
  // the command's id, typed whole
  assert.deepEqual(labels(rankCommands(items, "talpyDen.refresh")), ["Talpy Den: Refresh"]);
});

// (VS Code's palette doesn't put a label that starts with what's typed first: what matches is sorted as every command
// is, the recently used first, then by label)
test("as VS Code's palette orders them: the recently used first, the last one first, then by label", () => {
  const recent = ["talpyDen.refresh", "talpyDen.findChat"];
  const rows = commandRows(items, "", recent);
  assert.deepEqual(rows.slice(0, 3).map((r) => [commandLabel(items[r.index]), r.heading, r.recent]), [
    ["Talpy Den: Refresh", "recently used", true],
    ["Talpy Den: Find a Chat…", undefined, true],
    ["Talpy Chat: Allow Once (Questions: Send Answers)", "other commands", false],
  ]);
  const rest = rows.slice(2).map((r) => commandLabel(items[r.index]));
  assert.deepEqual(rest, [...rest].sort((a, b) => a.localeCompare(b)));
  assert.equal(rows.length, items.length, "nothing typed: every one");
  // with nothing recent, no heading
  assert.deepEqual(commandRows(items, "", []).filter((r) => r.heading), []);
  // what's typed: the matches, the recent ones first
  assert.deepEqual(labels(rankCommands(items, "hidden", ["talpyDen.showHiddenProjects"])), [
    "Talpy Den: Show Hidden Projects Again", "Talpy Den: Show Hidden Chats Again", "Talpy Den: Show Hidden Memories Again",
    "Talpy Den: Show Hidden Plans Again", "Talpy Den: Suggest Hidden Replies Again",
  ]);
});

test("the letters that match are VS Code's: a part as typed, else each word's", () => {
  assert.deepEqual(wordFilter("hidden pl", "Talpy Den: Show Hidden Plans Again"), [{ start: 16, end: 25 }]);
  assert.deepEqual(wordFilter("sh hid", "Talpy Den: Show Hidden Chats Again"), [{ start: 11, end: 13 }, { start: 15, end: 19 }]);
  assert.equal(wordFilter("plans show", "Talpy Den: Show Hidden Plans Again"), null, "words out of order: no match");
  const row = commandRows(items, "sh hid", []).find((r) => items[r.index].id === "talpyDen.showRemoved")!;
  assert.deepEqual(row.matches, [{ start: 11, end: 13 }, { start: 15, end: 19 }]);
});

// (the levels are Make Talpy …: "Quiet Talpy" matched "quit" by its words, Qui-et T-alpy, and came first by its label)
test("quit finds Quit Talpy Den first, not one of Talpy's levels", () => {
  assert.equal(commandLabel(items[commandRows(items, "quit", [])[0].index]), "Talpy Den: Quit Talpy Den");
  assert.ok(commandRows(items, "quiet", []).some((r) => items[r.index].id === "talpyDen.talpyQuiet"));
});

test("words that match only out of order: under similar commands, after the rest", () => {
  const rows = commandRows(items, "plans hidden", []);
  assert.deepEqual(rows.map((r) => [commandLabel(items[r.index]), r.heading, r.matches]), [
    ["Talpy Den: Show Hidden Plans Again", "similar commands", []],
  ]);
  // under three letters, none
  assert.deepEqual(commandRows(items, "zq", []), []);
});

test("the keys the app has for a command, as VS Code's keybinding label shows them", () => {
  assert.deepEqual(keyParts("ctrl+shift+enter"), ["Ctrl", "Shift", "Enter"]);
  assert.deepEqual(keyParts("ctrl+alt+shift+c"), ["Ctrl", "Shift", "Alt", "C"], "VS Code's order: Ctrl, Shift, Alt");
  assert.deepEqual(keyParts("alt+up"), ["Alt", "UpArrow"]);
  assert.deepEqual(keyParts("ctrl+down"), ["Ctrl", "DownArrow"]);
  assert.deepEqual(keyParts("alt+1"), ["Alt", "1"]);
  assert.deepEqual(keyParts("ctrl+,"), ["Ctrl", ","]);
  // Talpy Chat's in a chat window (its page takes them), none elsewhere; Open Settings' Ctrl+, in every window
  assert.equal(appKeyOf("talpyDen.chat.sendNow", true), "ctrl+enter");
  assert.equal(appKeyOf("talpyDen.chat.previousBookmark", true), "alt+up");
  assert.equal(appKeyOf("talpyDen.chat.sendNow", false), null);
  assert.equal(appKeyOf("talpyDen.openSettings", false), "ctrl+,");
  assert.equal(appKeyOf("talpyDen.openSettings", true), "ctrl+,");
  // Switch Dashboard and Chat Area's Ctrl+B in the dashboard's window, where it switches (Task 19b)
  assert.equal(appKeyOf("talpyDen.app.switchView", false), "ctrl+b");
  assert.equal(appKeyOf("talpyDen.app.switchView", true), null);
  // a tile with the keyboard (Task 19c): Talpy Chat's keys, and the dashboard's window's Ctrl+B
  assert.equal(appKeyOf("talpyDen.chat.sendNow", true, true), "ctrl+enter");
  assert.equal(appKeyOf("talpyDen.app.switchView", true, true), "ctrl+b");
  // VS Code's own keys the app hasn't (the global ones are Plasma's, 3b)
  for (const id of ["talpyDen.nextChat", "talpyDen.talpyChatNeedsYou", "talpyDen.allowOldest", "talpyDen.denyOldest"]) {
    assert.equal(appKeyOf(id, true), null, id);
  }
});

test("Ctrl+Shift+P and Ctrl+, are the app's keys, as a keydown matches them", () => {
  const keydown = (key: string, code: string, shift = false) => ({ key, code, ctrlKey: true, shiftKey: shift, altKey: false, metaKey: false });
  assert.deepEqual([bindingsOf("commands", "app"), bindingsOf("settings", "app")], [["ctrl+shift+p"], ["ctrl+,"]]);
  assert.ok(bindingMatches("ctrl+shift+p", keydown("P", "KeyP", true)));
  assert.ok(bindingMatches("ctrl+,", keydown(",", "Comma")));
  assert.ok(!bindingMatches("ctrl+,", keydown("<", "Comma", true)), "Ctrl+Shift+, isn't it");
});

// A toolbar button's tooltip and name, as VS Code's view title has them: its title, and the key the app has for it after
// it ("{0} ({1})", appendKeybinding)
test("a toolbar button's title has the app's key for it, as VS Code's \"Title (Key)\"", () => {
  assert.equal(titleAndKey("Open Settings", appKeyOf("talpyDen.openSettings", false)), "Open Settings (Ctrl+,)");
  assert.equal(titleAndKey("Switch Dashboard and Chat Area", appKeyOf("talpyDen.app.switchView", false)), "Switch Dashboard and Chat Area (Ctrl+B)");
  assert.equal(titleAndKey("Refresh", appKeyOf("talpyDen.refresh", false)), "Refresh");
});
