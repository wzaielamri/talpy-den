// The app's global shortcut (src/main/shortcut.ts AppShortcut) on a stand-in for Electron's
// globalShortcut: the setting's key registered as the app starts and again as it changes, a key that can't be taken
// said once in the log, none for "", all of it unregistered as the app quits; and what a press does, by the settings
// (the core's shortcutAct: core/test/shortcut.test.ts), through the tray's session runner, or the dashboard shown or
// hidden as a tray click does.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Emitter } from "../../core/src/events";
import type { SessionCall } from "../../core/src/session";
import { AppPages } from "../src/main/dashboard";
import { AppShortcut, GNOME_CHECKED_KEY, type GlobalShortcutLike, keepGnomeShortcut, namedShortcuts, shortcutPress } from "../src/main/shortcut";

// Electron's globalShortcut as the app uses it: what's registered now (key → its press), each call in order, and the
// keys another app holds (register says false for them)
function fakeShortcuts(taken: string[] = []) {
  const registered = new Map<string, () => void>();
  const calls: string[] = [];
  const gs: GlobalShortcutLike = {
    register(key, fn) {
      calls.push(`register ${key}`);
      if (taken.includes(key)) return false;
      registered.set(key, fn);
      return true;
    },
    unregisterAll() {
      calls.push("unregisterAll");
      registered.clear();
    },
  };
  return { gs, registered, calls };
}

// An AppShortcut on the stand-in: the setting's key (set: a new value, its change told), the presses, the log
function shortcut(key: string, taken: string[] = []) {
  const f = fakeShortcuts(taken);
  const changed = new Emitter<void>();
  const setting = { key };
  const logged: string[] = [];
  let presses = 0;
  const s = new AppShortcut({ gs: f.gs, key: () => setting.key, onDidChange: changed.event, press: () => void presses++, log: (m) => void logged.push(m) });
  const set = (to: string) => {
    setting.key = to;
    changed.fire();
  };
  return { ...f, s, set, logged, presses: () => presses };
}

test("the desktop's portal gets the shortcut named after the app (Talpy Den), the app's name its package's again right after, a throw too", () => {
  const f = fakeShortcuts(["Ctrl+Alt+F1"]);
  let name = "talpy-den";
  const seen: string[] = [];
  const app = { getName: () => name, setName: (to: string) => void (name = to) };
  const named = namedShortcuts({
    register(key, fn) {
      seen.push(name);
      if (key === "Nonsense") throw new Error("can't read it");
      return f.gs.register(key, fn);
    },
    unregisterAll: () => f.gs.unregisterAll(),
  }, app, "Talpy Den");
  assert.equal(named.register("Ctrl+Alt+Shift+C", () => undefined), true);
  assert.equal(named.register("Ctrl+Alt+F1", () => undefined), false, "a key another app has: false, as before");
  assert.throws(() => named.register("Nonsense", () => undefined), /can't read it/);
  assert.deepEqual(seen, ["Talpy Den", "Talpy Den", "Talpy Den"], "named so as each one is registered");
  assert.equal(name, "talpy-den", "the package's name again");
  named.unregisterAll();
  assert.deepEqual(f.calls, ["register Ctrl+Alt+Shift+C", "register Ctrl+Alt+F1", "unregisterAll"]);
});

test("registers the setting's key, and again when it changes", () => {
  const t = shortcut("Ctrl+Alt+Shift+C");
  assert.deepEqual([...t.registered.keys()], ["Ctrl+Alt+Shift+C"], "at once");
  t.registered.get("Ctrl+Alt+Shift+C")!();
  assert.equal(t.presses(), 1, "a press of the key presses");
  t.set("Super+F12");
  assert.deepEqual([...t.registered.keys()], ["Super+F12"]);
  assert.deepEqual(t.calls, ["register Ctrl+Alt+Shift+C", "unregisterAll", "register Super+F12"], "unregisterAll first");
  t.set("Super+F12"); // (another setting changed, or the same key set again: no new bind, which Plasma's portal would ask)
  assert.equal(t.calls.length, 3);
  t.s.dispose();
});

test("a key taken by another app is said once", () => {
  const t = shortcut("Ctrl+Alt+Shift+C", ["Ctrl+Alt+Shift+C"]);
  assert.equal(t.registered.size, 0);
  assert.equal(t.logged.length, 1);
  assert.match(t.logged[0], /The global shortcut Ctrl\+Alt\+Shift\+C couldn't be taken: another app has it, or the desktop refused it\. Pick another in Settings → Notifications → Shortcut key/);
  t.set("Super+F12");
  t.set("Ctrl+Alt+Shift+C");
  assert.equal(t.logged.length, 1, "the same key again: not said again");
  // Electron refuses an accelerator it can't read by throwing (the settings file takes none: acceleratorProblem)
  const odd = fakeShortcuts();
  const logged: string[] = [];
  const s = new AppShortcut({ gs: { ...odd.gs, register: () => { throw new Error("conversion failure"); } }, key: () => "Ctrl+Odd",
                              onDidChange: new Emitter<void>().event, press: () => undefined, log: (m) => void logged.push(m) });
  assert.equal(logged.length, 1, "said, not thrown");
  s.dispose();
  t.s.dispose();
});

test("\"\" registers nothing; quit unregisters all", () => {
  const t = shortcut("");
  assert.deepEqual([t.registered.size, t.calls], [0, []], "none: nothing registered, nothing unregistered");
  t.set("Ctrl+Alt+Shift+C");
  assert.equal(t.registered.size, 1);
  t.set("");
  assert.deepEqual([t.registered.size, t.calls.at(-1)], [0, "unregisterAll"]);
  t.set("Ctrl+Alt+Shift+C");
  t.s.dispose();
  assert.deepEqual([t.registered.size, t.calls.at(-1)], [0, "unregisterAll"], "the app quits: unregistered");
  t.set("Super+F12");
  assert.equal(t.registered.size, 0, "a change after quitting registers nothing");
  t.s.dispose();
  assert.equal(t.calls.filter((c) => c === "unregisterAll").length, 2, "set to none, then quit; quit once");
});

// A start in the tray (--hidden, the autostart entry's at login) binds nothing till the dashboard first shows: on
// Plasma's Wayland the first bind asks (Global Shortcuts Requested), which shouldn't come up at login. A start that
// shows the dashboard binds as it shows it
test("a --hidden start binds nothing until the dashboard shows", async () => {
  const f = fakeShortcuts();
  const changed = new Emitter<void>();
  const setting = { key: "Ctrl+Alt+Shift+C" };
  const pages = new AppPages({ get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined } as never, () => undefined);
  const s = new AppShortcut({ gs: f.gs, key: () => setting.key, onDidChange: changed.event, press: () => undefined, log: () => undefined,
                              after: pages.onDidShow });
  assert.deepEqual(f.calls, [], "in the tray: nothing bound");
  setting.key = "Super+F12";
  changed.fire();
  assert.deepEqual(f.calls, [], "a key set meanwhile: nothing bound yet");
  await pages.show();
  assert.deepEqual(f.calls, ["register Super+F12"], "the dashboard shown: the key set now");
  pages.hide();
  await pages.show();
  assert.equal(f.calls.length, 1, "shown again: nothing anew");
  s.dispose();
  // quit before it ever showed: nothing to let go, and a show after binds nothing
  const g = fakeShortcuts();
  const later = new AppPages({ get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined } as never, () => undefined);
  new AppShortcut({ gs: g.gs, key: () => "Ctrl+Alt+Shift+C", onDidChange: changed.event, press: () => undefined, log: () => undefined,
                    after: later.onDidShow }).dispose();
  await later.show();
  assert.deepEqual(g.calls, []);
  pages.dispose();
  later.dispose();
});

test("a press runs nextChat with needsYou from the setting", () => {
  const settings = { goesToChat: true, talpyChat: false };
  const ran: { call: SessionCall; label: string }[] = [];
  let shown = 0;
  const pages = { visible: false, focused: false, hide: () => assert.fail("not shown"), show: async () => void shown++ };
  const press = shortcutPress({ settings: { shortcutGoesToChat: () => settings.goesToChat, shortcutTalpyChat: () => settings.talpyChat },
                                run: (call, label) => void ran.push({ call, label }), pages });
  press();
  settings.talpyChat = true;
  press();
  // (the tray's runner: a failure names the command, Go to the Chat That Needs You or Talpy Chat with the Chat That
  // Needs You, as the command menu's; the label only where no command is that call)
  assert.deepEqual(ran, [{ call: { call: "nextChat" }, label: "Go to the Chat That Needs You" },
                         { call: { call: "nextChat", needsYou: true }, label: "Go to the Chat That Needs You" }]);
  settings.goesToChat = false;
  press();
  assert.deepEqual([ran.length, shown], [2, 1], "off: the dashboard, as a tray click");
});

test("with Shortcut goes to chat off, a press shows the dashboard, or hides it when it's shown and focused", () => {
  const pages = new AppPages({ get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined } as never, () => undefined);
  const press = shortcutPress({ settings: { shortcutGoesToChat: () => false, shortcutTalpyChat: () => true }, run: () => assert.fail("no session call"), pages });
  press();
  assert.deepEqual([pages.visible, pages.focused], [true, true], "made, shown and focused");
  press();
  assert.equal(pages.visible, false, "hidden, as a tray click hides it");
  press();
  assert.equal(pages.visible, true);
  pages.dispose();
});

// GNOME with Wayland: Shortcut key unset is none there (core's schema.ts specIn). A shortcut GNOME keeps already, added
// at a start of an earlier version, is written to the setting, so it stays bound (the same key, the same id: GNOME asks
// nothing); none kept, the log says how to turn it on; a key set already, nothing's asked of GNOME. Once only: the field
// cleared later (unset: none is the default there) stays cleared
test("on GNOME with Wayland, a shortcut GNOME keeps already is written to the setting, once; none, the log says how to turn it on", async () => {
  const run = async (o: { set?: string; kept?: string[] | Error; refuse?: boolean; checked?: boolean }) => {
    const file: Record<string, unknown> = o.set === undefined ? {} : { shortcutKey: o.set };
    const state: Record<string, unknown> = o.checked ? { [GNOME_CHECKED_KEY]: true } : {};
    const logged: string[] = [];
    let asked = 0;
    await keepGnomeShortcut({
      settings: {
        inspect: (key) => (key in file ? { global: file[key] } : undefined),
        update: async (key, value) => {
          if (o.refuse) throw new Error("the settings file isn't JSON");
          file[key] = value;
        },
      },
      state: {
        get: <T>(key: string, fallback: T) => (key in state ? state[key] as T : fallback),
        update: async (key, value) => void (state[key] = value),
      },
      kept: async () => {
        asked++;
        if (o.kept instanceof Error) throw o.kept;
        return o.kept ?? [];
      },
      log: (level, m) => void logged.push(`${level}: ${m}`),
    });
    return { file, logged, asked, checked: state[GNOME_CHECKED_KEY] === true };
  };
  const added = await run({ kept: ["Ctrl+Alt+Shift+C"] });
  assert.deepEqual([added.file, added.checked], [{ shortcutKey: "Ctrl+Alt+Shift+C" }, true]);
  assert.deepEqual(added.logged, ["info: The global shortcut Ctrl+Alt+Shift+C, which GNOME keeps for Talpy Den, is now set in Settings → Notifications → Shortcut key"]);
  assert.deepEqual((await run({ kept: ["Super+F12", "Ctrl+Alt+Shift+C"] })).file, { shortcutKey: "Ctrl+Alt+Shift+C" }, "Ctrl+Alt+Shift+C first, the one bound unasked");
  assert.deepEqual((await run({ kept: ["Super+F12"] })).file, { shortcutKey: "Super+F12" });
  const none = await run({ kept: [] });
  assert.deepEqual([none.file, none.checked], [{}, true]);
  assert.deepEqual(none.logged, ["info: The global shortcut is off: on GNOME with Wayland, enter a key in Settings → Notifications → Shortcut key to turn it on"]);
  const failed = await run({ kept: new Error("no gsettings") });
  assert.deepEqual([failed.file, failed.checked, failed.logged], [{}, false, []], "GNOME didn't answer: asked again at the next start");
  const refused = await run({ kept: ["Ctrl+Alt+Shift+C"], refuse: true });
  assert.deepEqual(refused.logged, ["warn: The global shortcut Ctrl+Alt+Shift+C, which GNOME keeps for Talpy Den, couldn't be set: the settings file isn't JSON"]);
  assert.equal(refused.checked, false, "not set: tried again at the next start");
  const set = await run({ set: "", kept: ["Ctrl+Alt+Shift+C"] });
  assert.deepEqual([set.file, set.asked, set.logged, set.checked], [{ shortcutKey: "" }, 0, [], true], "set already (none, here): GNOME not asked, nothing said");
  const cleared = await run({ checked: true, kept: ["Ctrl+Alt+Shift+C"] });
  assert.deepEqual([cleared.file, cleared.asked, cleared.logged], [{}, 0, []], "checked at an earlier start, the field cleared since: left so");
});
