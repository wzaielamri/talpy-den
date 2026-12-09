// Talpy Chat's keys in the app (Talpy Den's own windows: keys.mjs's app column): Plasma's, each one, and its own two
// (the command menu's and the settings') on keys neither Plasma nor VS Code uses; the page takes the keys VS Code's
// commands give a chat tab itself (bindingMatches: a keydown against a command's default keybinding, as package.json
// writes it), and each command's key goes to the page as the id its onKey takes (CHAT_KEYS, core/src/shared/pane.ts).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHAT_KEYS } from "../../core/src/shared/pane";
import { bindingMatches, bindingsOf, KEYS, keyText } from "../vendor/keys.mjs";

// The keys a column names: "Ctrl+1 / Ctrl+2 / Ctrl+3", "Tab or →", "Alt+1 … Alt+4" are each more than one
function named(text: string): string[] {
  return text.split(/ \/ | or | … /).map((k) => k.trim()).filter(Boolean);
}

test("every Plasma key has an app key, equal to it", () => {
  for (const k of KEYS) {
    assert.equal(typeof k.app, "string", `${k.id} has an app key`);
    if (k.plasma) assert.equal(k.app, k.plasma, k.id);
  }
  assert.equal(keyText("chats", "app"), "Ctrl+Tab / Ctrl+Shift+Tab");
  assert.equal(keyText("close", "app"), "Ctrl+W");
  assert.equal(keyText("needsYou", "app"), "", "Plasma's: none (a global shortcut there: 3b)");
});

// (area: the dashboard's window's views in turn, as VS Code's Toggle Primary Side Bar Visibility's key, Ctrl+B: the
// dashboard, both, the chat area; Task 19b)
test("the app's own keys are free in Plasma's and VS Code's tables", () => {
  const own = KEYS.filter((k) => !k.plasma && k.app);
  assert.deepEqual(own.map((k) => [k.id, k.app, k.plasma, k.vscode]), [["commands", "Ctrl+Shift+P", "", ""], ["settings", "Ctrl+,", "", ""],
    ["findChat", "Ctrl+P", "", ""], ["area", "Ctrl+B", "", ""]]);
  assert.deepEqual(bindingsOf("findChat", "app"), ["ctrl+p"]);
  assert.equal(KEYS.find((k) => k.id === "area")?.what, "Dashboard, both, chat area (the dashboard's window)");
  assert.deepEqual(bindingsOf("area", "app"), ["ctrl+b"]);
  const press = (key: string, shift = false) => ({ key, code: "KeyB", ctrlKey: true, shiftKey: shift, altKey: false, metaKey: false });
  assert.deepEqual([bindingMatches("ctrl+b", press("b")), bindingMatches("ctrl+b", press("B", true))], [true, false], "not the bookmarks' Ctrl+Shift+B");
  const taken = new Set(KEYS.flatMap((k) => [...named(k.plasma), ...named(k.vscode)]));
  // (and none of VS Code's bindings in package.json: its commands' keys, as the page takes them in the app)
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const bound = (manifest.contributes.keybindings as { key: string }[]).map((b) => b.key);
  for (const k of own) {
    assert.ok(!taken.has(k.app!), `${k.id}: ${k.app}`);
    const binding = k.app!.toLowerCase();
    assert.ok(!bound.includes(binding), `${k.id}: ${binding}`);
  }
});

// A keydown as the page gets it (KeyboardEvent's fields the match reads)
function keydown(key: string, code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}) {
  return { key, code, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta };
}

test("a keydown matches a command's binding: its modifiers exactly, a letter as typed, a digit by its key", () => {
  assert.ok(bindingMatches("ctrl+f", keydown("f", "KeyF", { ctrl: true })));
  assert.ok(!bindingMatches("ctrl+f", keydown("f", "KeyF", { ctrl: true, shift: true })), "Ctrl+Shift+F isn't Ctrl+F");
  assert.ok(!bindingMatches("ctrl+f", keydown("f", "KeyF")), "nor is F alone");
  assert.ok(bindingMatches("ctrl+shift+c", keydown("C", "KeyC", { ctrl: true, shift: true })));
  assert.ok(bindingMatches("ctrl+enter", keydown("Enter", "Enter", { ctrl: true })));
  assert.ok(bindingMatches("ctrl+enter", keydown("Enter", "NumpadEnter", { ctrl: true })));
  assert.ok(bindingMatches("ctrl+shift+enter", keydown("Enter", "Enter", { ctrl: true, shift: true })));
  assert.ok(!bindingMatches("ctrl+enter", keydown("Enter", "Enter", { ctrl: true, shift: true })));
  assert.ok(bindingMatches("alt+1", keydown("1", "Digit1", { alt: true })));
  assert.ok(bindingMatches("alt+1", keydown("&", "Digit1", { alt: true })), "AZERTY's 1 key: by its key, not its character");
  assert.ok(bindingMatches("ctrl+up", keydown("ArrowUp", "ArrowUp", { ctrl: true })));
  assert.ok(bindingMatches("alt+down", keydown("ArrowDown", "ArrowDown", { alt: true })));
  // a letter as the layout types it (AZERTY's A is where QWERTY's Q is), by its key where the layout isn't Latin
  assert.ok(bindingMatches("alt+a", keydown("a", "KeyQ", { alt: true })));
  assert.ok(!bindingMatches("alt+a", keydown("q", "KeyA", { alt: true })));
  assert.ok(bindingMatches("ctrl+f", keydown("а", "KeyF", { ctrl: true })), "a Cyrillic layout: the F key");
  // a Mac's: Cmd for Ctrl
  assert.ok(bindingMatches("ctrl+f", keydown("f", "KeyF", { meta: true }), true));
  assert.ok(!bindingMatches("ctrl+f", keydown("f", "KeyF", { ctrl: true }), true));
  assert.ok(!bindingMatches("ctrl+f", keydown("f", "KeyF", { ctrl: true, meta: true })));
});

test("every key VS Code's commands give a chat tab matches its binding, and goes to the page as its onKey's id", () => {
  const pressed: Record<string, Parameters<typeof keydown>> = {
    "ctrl+enter": ["Enter", "Enter", { ctrl: true }], "alt+enter": ["Enter", "Enter", { alt: true }],
    "ctrl+shift+enter": ["Enter", "Enter", { ctrl: true, shift: true }], "ctrl+l": ["l", "KeyL", { ctrl: true }],
    "alt+1": ["1", "Digit1", { alt: true }], "alt+2": ["2", "Digit2", { alt: true }], "alt+3": ["3", "Digit3", { alt: true }],
    "alt+4": ["4", "Digit4", { alt: true }], "alt+y": ["y", "KeyY", { alt: true }], "alt+a": ["a", "KeyA", { alt: true }],
    "alt+n": ["n", "KeyN", { alt: true }], "ctrl+up": ["ArrowUp", "ArrowUp", { ctrl: true }], "ctrl+down": ["ArrowDown", "ArrowDown", { ctrl: true }],
    "ctrl+d": ["d", "KeyD", { ctrl: true }], "ctrl+shift+b": ["B", "KeyB", { ctrl: true, shift: true }],
    "alt+up": ["ArrowUp", "ArrowUp", { alt: true }], "alt+down": ["ArrowDown", "ArrowDown", { alt: true }], "ctrl+f": ["f", "KeyF", { ctrl: true }],
    "ctrl+o": ["o", "KeyO", { ctrl: true }], "ctrl+1": ["1", "Digit1", { ctrl: true }], "ctrl+2": ["2", "Digit2", { ctrl: true }],
    "ctrl+3": ["3", "Digit3", { ctrl: true }], "ctrl+t": ["t", "KeyT", { ctrl: true }], "ctrl+shift+c": ["C", "KeyC", { ctrl: true, shift: true }],
    "ctrl+shift+o": ["O", "KeyO", { ctrl: true, shift: true }],
  };
  const tab = KEYS.flatMap((k) => k.commands ?? []).filter(([command]) => command.startsWith("talpyDen.chat."));
  assert.equal(tab.length, Object.keys(pressed).length);
  for (const [command, binding] of tab) {
    assert.ok(pressed[binding], binding);
    const e = keydown(...pressed[binding]);
    assert.deepEqual(tab.filter(([, b]) => bindingMatches(b, e)).map(([c]) => c), [command], `${binding}: only ${command}`);
    assert.equal(typeof CHAT_KEYS[command], "string", command);
  }
  // (the id each takes, as onKey has them; the list and Stop are the page's own keys: ? and Esc)
  assert.deepEqual([CHAT_KEYS["talpyDen.chat.find"], CHAT_KEYS["talpyDen.chat.reply1"], CHAT_KEYS["talpyDen.chat.sendNow"]], ["find", "chip1", "sendNow"]);
  assert.deepEqual([CHAT_KEYS["talpyDen.chat.stop"], CHAT_KEYS["talpyDen.chat.keys"]], ["stop", "help"]);
});

// The app's window keys (app/src/main/chats.ts: Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab) are the table's app column, as the
// ? list shows them, made bindings: one source for both
test("the app's window keys are its keys table's, as bindings", () => {
  assert.deepEqual(bindingsOf("close", "app"), ["ctrl+w"]);
  assert.deepEqual(bindingsOf("chats", "app"), ["ctrl+tab", "ctrl+shift+tab"]);
  assert.deepEqual([bindingsOf("chats", "vscode"), bindingsOf("nothing", "app")], [[], []]);
  const press = (key: string, code: string, shift = false) => ({ key, code, ctrlKey: true, shiftKey: shift, altKey: false, metaKey: false });
  assert.deepEqual(bindingsOf("chats", "app").map((b) => bindingMatches(b, press("Tab", "Tab", true))), [false, true]);
  assert.ok(bindingMatches(bindingsOf("close", "app")[0], press("w", "KeyW")));
});
