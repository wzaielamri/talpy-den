// The app's global shortcut (release 3b), what the core decides of it: what a press does, as the Plasma widget's key
// (main.qml onActivated and goToNextChat, its settings' three choices: Opens the popup; Goes to the chat that needs
// you, in its own window; or in Talpy Chat), and which keys the setting Shortcut key takes. The app registers the key
// with Electron's globalShortcut (app/src/main/shortcut.ts: a key grab on X11; on Wayland the desktop's GlobalShortcuts
// portal, where Plasma keeps the key it bound first).

// (No import: schema.ts reads acceleratorProblem, and the pages read schema.ts with a type-check that has no Node.)

// A press: the session's call, as the command menu's command of that name has it (talpyDen.nextChat, Go to the Chat
// That Needs You; talpyDen.talpyChatNeedsYou, Talpy Chat with the Chat That Needs You: the chat waiting longest, then
// the next one if pressed again within 30 s, Actions.nextChat; with none, the dashboard), so a failure is said by its
// command's name, as the tray's item's is; or the dashboard shown, or hidden when it's shown and focused, as a tray
// click does (the widget's: Plasma opens or closes its popup)
export type ShortcutAct = { call: "nextChat"; needsYou?: true } | { show: "dashboard" };

export function shortcutAct(goesToChat: boolean, inTalpyChat: boolean): ShortcutAct {
  if (!goesToChat) return { show: "dashboard" };
  return inTalpyChat ? { call: "nextChat", needsYou: true } : { call: "nextChat" };
}

// Electron's accelerator words (its keyboard_util.cc, read in lower case): the modifiers (CommandOrControl is Ctrl on
// Linux; Command, Cmd, Meta and Super the Super key) and the keys' names; a key is also one ASCII character Electron
// knows (a letter, a digit or a sign: those of a shifted digit or sign add Shift, as Electron does), or F1 to F24
const MODIFIERS = new Set(["ctrl", "control", "commandorcontrol", "cmdorctrl", "alt", "option", "altgr", "shift", "super", "meta", "command", "cmd"]);
const NAMED_KEYS = new Set(["backspace", "capslock", "delete", "down", "end", "enter", "esc", "escape", "home", "insert", "left",
  "medianexttrack", "mediaplaypause", "mediaprevioustrack", "mediastop", "numadd", "numdec", "numdiv", "numlock", "nummult", "numsub",
  "pagedown", "pageup", "plus", "printscreen", "return", "right", "scrolllock", "space", "tab", "up", "volumedown", "volumemute", "volumeup",
  ...Array.from({ length: 10 }, (_, n) => `num${n}`)]);
const CHARACTERS = /^[a-z0-9)!@#$%^&*(:;=<,_\-.>?/~`{\]\[|\\}'"]$/;
const FUNCTION_KEY = /^f([1-9]|1[0-9]|2[0-4])$/;
// (keys that take nothing from typing, so they may go alone: the F keys, the media and volume keys, Print Screen)
const ALONE = /^(f([1-9]|1[0-9]|2[0-4])|media.*|volume.*|printscreen)$/;
// (the modifiers that take a key out of typing: Ctrl, Alt, Super; not Shift or AltGr, which type characters)
const COMMANDING = new Set(["ctrl", "control", "commandorcontrol", "cmdorctrl", "alt", "option", "super", "meta", "command", "cmd"]);

function isKey(name: string): boolean {
  return NAMED_KEYS.has(name) || FUNCTION_KEY.test(name) || CHARACTERS.test(name);
}

// Why a key isn't one the global shortcut can be, or null: modifiers, then one key, joined by + (spaces round them as
// you like, any case), as Electron reads accelerators but stricter (Electron takes "Foo+X" as X and "Ctrl+C+D" as
// Ctrl+D); a key that types (a letter, a digit, a sign, Space, Enter…) only with Ctrl, Alt or Super, since alone or with
// Shift it would be taken from every app. "" (or blank): none, no problem
export function acceleratorProblem(key: string): string | null {
  const shown = key.trim();
  if (!shown) return null;
  const parts = shown.split("+").map((p) => p.trim());
  if (parts.some((p) => !p)) return `"${shown}" has an empty part (the + key is written Plus)`;
  const names = parts.map((p) => p.toLowerCase());
  const last = parts.length - 1;
  const odd = names.findIndex((n, i) => i < last && !MODIFIERS.has(n) && !isKey(n));
  if (odd >= 0) return `"${parts[odd]}" isn't a modifier (Ctrl, Alt, Shift, AltGr or Super)`;
  const keys = parts.filter((_, i) => !MODIFIERS.has(names[i]));
  if (MODIFIERS.has(names[last])) return keys.length ? `"${shown}" ends with a modifier: the modifiers first, then the key` : `"${shown}" has no key after its modifiers`;
  if (!isKey(names[last])) return `"${parts[last]}" isn't a key (A to Z, 0 to 9, F1 to F24, a sign, Space, Enter, Tab, Up, Home, Plus…)`;
  if (keys.length > 1) {
    const listed = `${keys.slice(0, -1).join(", ")} and ${keys[keys.length - 1]}`;
    return `"${shown}" has ${keys.length === 2 ? "two" : keys.length} keys, ${listed}: a shortcut is modifiers, then one key`;
  }
  if (!ALONE.test(names[last]) && !names.slice(0, last).some((m) => COMMANDING.has(m))) {
    return `"${shown}" would take ${parts[last]} from every app: add Ctrl, Alt or Super`;
  }
  return null;
}

// The keys of the app's global shortcuts GNOME keeps (GNOME 48 and later keep them once you add them in its question,
// Add Keyboard Shortcuts, and forget a Cancel), from `gsettings get` of the app's shortcuts there: each one's id is
// Electron's, 32 hex digits, "-", then its key as Electron writes it ([('3244…733A-Ctrl+Alt+Shift+C', {'shortcuts':
// <['<Shift><Control><Alt>c']>, …})], "@a(sa{sv}) []" for none). A key the setting doesn't take is left out
export function gnomeKeptKeys(gsettings: string): string[] {
  return [...gsettings.matchAll(/\('[0-9A-Fa-f]{32}-([^']+)'/g)].map((m) => m[1]).filter((key) => acceleratorProblem(key) === null);
}
