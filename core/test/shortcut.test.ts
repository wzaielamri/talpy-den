// The app's global shortcut (core/src/app/shortcut.ts, release 3b Task 34): what a press does, as the Plasma widget's
// key (main.qml onActivated, goToNextChat; its settings' three choices), and which keys the setting takes (Electron's
// accelerators, stricter: modifiers, then one key). The app's side (Electron's globalShortcut) is app/test/shortcut.test.ts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { problemWith, settingProblem, specOf } from "../src/app/schema";
import { acceleratorProblem, gnomeKeptKeys, shortcutAct } from "../src/app/shortcut";
import { settingsOf } from "../src/settings";
import { FakeHost } from "./fakeHost";

test("the act: to the chat in its window, in Talpy Chat, or the dashboard", () => {
  // (the session's call as the command menu's command of that name has it, so a failure names it as the tray's item)
  assert.deepEqual(shortcutAct(true, false), { call: "nextChat" }, "Go to the Chat That Needs You: in its own window");
  assert.deepEqual(shortcutAct(true, true), { call: "nextChat", needsYou: true }, "Talpy Chat with the Chat That Needs You");
  assert.deepEqual(shortcutAct(false, false), { show: "dashboard" }, "Opens the dashboard (the widget's: the popup)");
  assert.deepEqual(shortcutAct(false, true), { show: "dashboard" }, "Shortcut opens Talpy Chat counts only with Shortcut goes to chat");
});

test("accelerators: Ctrl+Alt+Shift+C and Super+F12 are fine; \"Ctrl+\", \"Foo+X\" and \"Ctrl+Alt+Shift+C+D\" aren't; \"\" is none", () => {
  for (const fine of ["Ctrl+Alt+Shift+C", "Super+F12", "ctrl+alt+shift+c", "Ctrl + Alt + K", "CommandOrControl+Shift+Space", "Meta+Alt+Y",
                      "Alt+F4", "Ctrl+Plus", "Ctrl+/", "Ctrl+Shift+num5", "AltGr+Ctrl+J", "F12", "MediaPlayPause", "PrintScreen", "Shift+F24"]) {
    assert.equal(acceleratorProblem(fine), null, fine);
  }
  assert.equal(acceleratorProblem(""), null, "none: no shortcut, no problem");
  assert.equal(acceleratorProblem("  "), null, "blank is none too");
  const refused: Record<string, RegExp> = {
    "Ctrl+": /"Ctrl\+" has an empty part/,
    "+C": /empty part/,
    "Ctrl++C": /empty part.*Plus/,
    "Foo+X": /"Foo" isn't a modifier/,
    "Ctrl+Alt+Shift+C+D": /two keys, C and D/,
    "Ctrl+Shift": /no key after its modifiers/,
    "Ctrl+Foo": /"Foo" isn't a key/,
    "Ctrl+F25": /"F25" isn't a key/,
    "Ctrl+é": /"é" isn't a key/,
    "C": /would take C from every app: add Ctrl, Alt or Super/,
    "Shift+Space": /would take Space from every app/,
    "AltGr+Q": /would take Q from every app/,
  };
  for (const [key, why] of Object.entries(refused)) assert.match(acceleratorProblem(key) ?? "(none)", why, key);
});

test("the settings file takes no shortcut key Electron's grammar refuses", () => {
  const spec = specOf("shortcutKey")!;
  assert.equal(problemWith(spec, "Ctrl+Alt+Shift+C"), null);
  assert.equal(problemWith(spec, ""), null, "none");
  assert.match(problemWith(spec, "Ctrl+") ?? "", /^shortcutKey isn't a shortcut: "Ctrl\+" has an empty part/);
  // (the settings page's words under its field: the key's problem alone, without the setting's id)
  assert.match(settingProblem(spec, "Ctrl+") ?? "", /^"Ctrl\+" has an empty part/);
  assert.equal(settingProblem(spec, "Ctrl+Alt+Shift+C"), null);
  assert.match(problemWith(spec, 3) ?? "", /must be text/);
  assert.equal(problemWith(specOf("soundDone")!, "Ctrl+"), null, "only the shortcut's key is read as one");
  // (the getter: unset, Ctrl+Alt+Shift+C, VS Code's key for Go to the Chat That Needs You, Q2; set empty, none)
  const fake = new FakeHost();
  const settings = settingsOf(fake);
  assert.equal(settings.shortcutKey(), "Ctrl+Alt+Shift+C");
  fake.set("shortcutKey", " Super+F12 ");
  assert.equal(settings.shortcutKey(), "Super+F12");
  fake.set("shortcutKey", "");
  assert.equal(settings.shortcutKey(), "", "none: no key taken");
});

// GNOME's own list of the app's global shortcuts (gsettings get …global-shortcuts.application:/…/<app id>/ shortcuts), as
// GNOME 51 writes it once Add is pressed: the keys in Electron's ids
test("the keys GNOME keeps: read from Electron's ids in gsettings' list", () => {
  const added = "[('3244818B48FEC4A7A8C3559004A1733A-Ctrl+Alt+Shift+C', {'shortcuts': <['<Shift><Control><Alt>c']>, 'description': <'talpy-den shortcut: Ctrl+Alt+Shift+C'>})]\n";
  assert.deepEqual(gnomeKeptKeys(added), ["Ctrl+Alt+Shift+C"]);
  assert.deepEqual(gnomeKeptKeys("@a(sa{sv}) []\n"), [], "none added (a Cancel keeps nothing)");
  assert.deepEqual(gnomeKeptKeys(""), []);
  const two = "[('3244818B48FEC4A7A8C3559004A1733A-Ctrl+Alt+Shift+C', {'description': <'a'>}), ('0123456789abcdef0123456789ABCDEF-Super+F12', {'description': <'b'>}), "
    + "('0123456789abcdef0123456789ABCDEF-Odd+Thing', {}), ('not-an-id', {})]";
  assert.deepEqual(gnomeKeptKeys(two), ["Ctrl+Alt+Shift+C", "Super+F12"], "a key the setting doesn't take, or an id not Electron's, left out");
});
