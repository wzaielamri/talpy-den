// The app's commands (core/src/app/commands.ts): VS Code's, read from vscode/package.json (its palette's commands, their
// titles and categories, its view/title menu's groups, orders and when clauses, its buttons' icons), each running what
// extension.ts runs for it; the app's own three; and why the six the app hasn't stay VS Code's.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import {
  APP_COMMANDS, APP_SUBMENUS, type AppAction, appActions, type AppCommand, commandFailed, commandName, commandOfCall, type MenuShown, runAppCommand,
  SESSION_COMMANDS, shownCommands, viewTitle, VSCODE_ONLY, when,
} from "../src/app/commands";
import type { HostSettings } from "../src/host";
import type { SessionCall } from "../src/session";
import { CHAT_KEYS } from "../src/shared/pane";
import { repoPath } from "./support/repo";

interface Contributed { command: string; title: string; category?: string; icon?: string }
interface MenuEntry { command?: string; submenu?: string; when?: string; group?: string }
const manifest = () => JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8")) as {
  contributes: { commands: Contributed[]; submenus: { id: string; label: string }[];
                 menus: { "view/title": MenuEntry[]; commandPalette: MenuEntry[] } & Record<string, MenuEntry[]> };
};

// Settings as a test sets them (talpyDen.<key> without its section; unset: the fallback, as SettingsFile's default)
function settingsOf(values: Record<string, unknown>): HostSettings {
  return {
    get: <T>(key: string, fallback: T) => (key in values ? (values[key] as T) : fallback),
    update: async () => undefined,
    inspect: () => undefined,
    other: <T>(_section: string, _key: string, fallback: T) => fallback,
    updateOther: async () => undefined,
    watchOther: () => () => ({ dispose: () => undefined }),
    onDidChange: () => ({ dispose: () => undefined }),
  };
}
const none = settingsOf({});
const byId = (id: string): AppCommand => {
  const found = APP_COMMANDS.find((c) => c.id === id);
  assert.ok(found, `${id} is in APP_COMMANDS`);
  return found;
};

test("every command VS Code's palette shows is in the app, with its title and category, or in VSCODE_ONLY with why", () => {
  const { contributes } = manifest();
  for (const c of contributes.commands) {
    if (c.command in VSCODE_ONLY) {
      assert.ok(VSCODE_ONLY[c.command].length > 10, `${c.command}: why the app hasn't it`);
      assert.ok(!APP_COMMANDS.some((a) => a.id === c.command), `${c.command}: not in the app too`);
      continue;
    }
    const command = byId(c.command);
    assert.deepEqual([command.title, command.category], [c.title, c.category], c.command);
    // (a toolbar button's icon, package.json's; a menu's item has none, as VS Code's menus draw none)
    const icon = command.toolbar !== undefined && c.icon ? /^\$\(([\w-]+)\)$/.exec(c.icon)![1] : undefined;
    assert.equal(command.icon, icon, `${c.command}: its icon`);
  }
  assert.deepEqual(VSCODE_ONLY, {
    "talpyDen.openInEditor": "the app's dashboard is a window of its own",
    "talpyDen.sendPlanFeedback": "plan comments stay VS Code's (spec)",
    "talpyDen.planComment.add": "plan comments stay VS Code's (spec)",
    "talpyDen.planComment.delete": "plan comments stay VS Code's (spec)",
    "talpyDen.chatOpenInEditor": "the app's chats have windows of their own and tiles of the chat area",
    "talpyDen.chatViewNewChat": "the app's chats have windows of their own and tiles of the chat area",
    "talpyDen.openTalpyChat": "the app's chats are in its own window, not beside an editor",
    "talpyDen.chatMoveToSideBar": "the app's chats have windows of their own and tiles of the chat area",
  });
  // the hints of the app's pages name these: by these titles, in the command menu and the toolbar's … menu
  assert.equal(byId("talpyDen.toggleDemo").title.startsWith("Toggle Demo Data"), true);
  assert.equal(byId("talpyDen.answerPermissions").title, "Answer Claude's Permission Prompts from Talpy Den…");
  assert.equal(byId("talpyDen.switchAccount").title, "Default Claude Account…");
  assert.equal(byId("talpyDen.switchAccount").menu, undefined, "in the Accounts submenu");
  // the app's own, after VS Code's: each "talpyDen.app.<name>", doing its AppAction
  const own = APP_COMMANDS.filter((c) => c.id.startsWith("talpyDen.app."));
  assert.deepEqual(own.map((c) => [c.id, c.category, c.title, c.run]), [
    ["talpyDen.app.switchView", "Talpy Den", "Switch Dashboard and Chat Area", { app: "switchView" }],
    ["talpyDen.app.setUpAgain", "Talpy Den", "Set Up Talpy Den Again…", { app: "setUpAgain" }],
    ["talpyDen.app.showDashboard", "Talpy Den", "Show Talpy Den", { app: "showDashboard" }],
    ["talpyDen.app.about", "Talpy Den", "About Talpy Den", { app: "about" }],
    ["talpyDen.app.quit", "Talpy Den", "Quit Talpy Den", { app: "quit" }],
  ]);
  assert.equal(APP_COMMANDS.length, contributes.commands.length - Object.keys(VSCODE_ONLY).length + own.length);
  // ("Category: Title" names each one apart, as VS Code's palette lists them)
  const labels = APP_COMMANDS.map((c) => `${c.category}: ${c.title}`);
  assert.equal(new Set(labels).size, labels.length);
});

test("package.json's palette matches SESSION_COMMANDS, APP_COMMANDS and VSCODE_ONLY", () => {
  const { contributes } = manifest();
  const app: Record<string, AppAction> = {
    "talpyDen.openSettings": "openSettings", "talpyDen.showLog": "showLog", "talpyDen.setupUsageBars": "setUpUsageBars",
    "talpyDen.removeUsageBars": "removeUsageBars", "talpyDen.openUsagePage": "openUsagePage",
  };
  for (const c of contributes.commands) {
    if (c.command in VSCODE_ONLY) continue;
    const command = byId(c.command);
    if (c.command in app) {
      assert.deepEqual(command.run, { app: app[c.command] }, c.command);
      assert.ok(!(c.command in SESSION_COMMANDS), `${c.command}: not the session's`);
    } else {
      assert.deepEqual(command.run, SESSION_COMMANDS[c.command], `${c.command}: its session call, as extension.ts runs it`);
    }
  }
  // SESSION_COMMANDS (extension.ts registers its session commands from it): package.json's, and the old ids of the
  // games and of Playful Talpy on or off (a keybinding to them goes on working)
  const ids = new Set(contributes.commands.map((c) => c.command));
  assert.deepEqual(Object.keys(SESSION_COMMANDS).filter((id) => !ids.has(id)), ["talpyDen.playWithTalpy", "talpyDen.playfulOn", "talpyDen.playfulOff"]);
  assert.deepEqual(SESSION_COMMANDS["talpyDen.playWithTalpy"], { call: "play" });
  assert.deepEqual(SESSION_COMMANDS["talpyDen.playfulOn"], { call: "setTalpyLevel", level: "playful" });
  assert.deepEqual(SESSION_COMMANDS["talpyDen.playfulOff"], { call: "setTalpyLevel", level: "quiet" });
  assert.deepEqual(["talpyDen.talpyPlayful", "talpyDen.talpyQuiet", "talpyDen.talpyStill"].map((id) => SESSION_COMMANDS[id]),
    [{ call: "setTalpyLevel", level: "playful" }, { call: "setTalpyLevel", level: "quiet" }, { call: "setTalpyLevel", level: "still" }]);
  // Talpy Chat's: CHAT_KEYS's ids, as the chat tab's keys run them
  for (const [id, key] of Object.entries(CHAT_KEYS)) assert.deepEqual(SESSION_COMMANDS[id], { call: "chatKey", key });
  assert.deepEqual(SESSION_COMMANDS["talpyDen.talpyChatNeedsYou"], { call: "nextChat", needsYou: true });
  assert.deepEqual(SESSION_COMMANDS["talpyDen.showRemoved"], { call: "showHidden", kind: "chats" });
  assert.deepEqual(SESSION_COMMANDS["talpyDen.runWithTalpy"], { call: "play", game: "run" });
  // extension.ts registers them from it (the source says so; activate.test.ts checks every command is registered)
  const extension = fs.readFileSync(repoPath("vscode", "src", "extension.ts"), "utf8");
  assert.match(extension, /Object\.entries\(SESSION_COMMANDS\)/);
  for (const id of Object.keys(SESSION_COMMANDS)) assert.ok(!extension.includes(`"${id}"`), `${id}: registered from SESSION_COMMANDS alone`);
});

test("every APP_COMMANDS when parses with when()'s subset", () => {
  const { contributes } = manifest();
  const palette = new Map(contributes.menus.commandPalette.map((m) => [m.command, m.when]));
  const viewTitles = new Map(contributes.menus["view/title"].filter((m) => m.command).map((m) => [m.command, m]));
  for (const c of APP_COMMANDS) {
    for (const clause of [c.when, c.menuWhen]) if (clause !== undefined) assert.equal(typeof when(clause, {}, none), "boolean", `${c.id}: ${clause}`);
    // the palette's when, as package.json's commandPalette has it (Talpy Chat's: none, chatInFront decides)
    if (c.category === "Talpy Chat") assert.equal(c.when, undefined, c.id);
    else assert.equal(c.when, palette.get(c.id), c.id);
    // the toolbar's and the … menu's: view/title's, without its view == talpyDen.view
    const entry = viewTitles.get(c.id);
    const menuWhen = entry?.when?.replace(/^view == talpyDen\.view( && )?/, "") || undefined;
    assert.equal(c.menuWhen, menuWhen, c.id);
    const group = entry?.group;
    // (the app's own: in no view/title; Switch Dashboard and Chat Area is its toolbar's first button, its layout control)
    if (c.id === "talpyDen.app.switchView") assert.deepEqual([entry, c.toolbar, c.menu, c.icon], [undefined, 0, undefined, "layout-sidebar-left"], c.id);
    else if (group?.startsWith("navigation@")) assert.deepEqual([c.toolbar, c.menu], [Number(group.slice("navigation@".length)), undefined], c.id);
    else assert.deepEqual([c.toolbar, c.menu], [undefined, group], c.id);
  }
  // (VS Code on Windows, where no chat can be started yet: nothing of New Chat… and the agents)
  const windows = [...APP_COMMANDS, ...APP_SUBMENUS].filter((c) => [(c as { when?: string }).when, c.menuWhen].some((w) => w && !when(w, { isWindows: true }, none) && when(w, {}, none)));
  assert.deepEqual(windows.map((c) => c.id), ["talpyDen.newChat", "talpyDen.agents", "talpyDen.addAgent", "talpyDen.defaultAgent", "talpyDen.agentsMenu"]);
  for (const odd of ["(talpyDen.needsYou)", "talpyDen.needsYou ||", "a =~ /b/", "a in b", "a != 'b'", ""]) {
    assert.throws(() => when(odd, {}, none), /when/, odd);
  }
});

// VS Code's submenus (Games, Talpy's level) in the app's … menu: package.json's, with their labels, their view/title
// clauses and places, and their commands, each with its group and order; the app's checks parse too
test("the … menu's submenus are package.json's", () => {
  const { contributes } = manifest();
  assert.deepEqual(APP_SUBMENUS.map((m) => [m.id, m.label]), contributes.submenus.map((m) => [m.id, m.label]));
  for (const m of APP_SUBMENUS) {
    const entries = contributes.menus["view/title"].filter((e) => e.submenu === m.id);
    assert.equal(entries.length, 1, m.id);
    assert.deepEqual([m.menuWhen, m.menu], [entries[0].when?.replace(/^view == talpyDen\.view( && )?/, "") || undefined, entries[0].group], m.id);
    assert.equal(typeof when(m.menuWhen ?? "a", {}, none), "boolean");
    assert.deepEqual(m.items.map((i) => [i.id, i.menu]), contributes.menus[m.id].map((e) => [e.command, e.group]), m.id);
    for (const i of m.items) {
      assert.ok(APP_COMMANDS.some((c) => c.id === i.id), i.id);
      if (i.checkedWhen !== undefined) assert.equal(typeof when(i.checkedWhen, {}, none), "boolean", i.id);
    }
  }
  // (a submenu's command is in no view/title of its own, so the … menu has it once, in its submenu)
  const inSubmenus = new Set(APP_SUBMENUS.flatMap((m) => m.items.map((i) => i.id)));
  for (const id of inSubmenus) assert.equal(byId(id).menu, undefined, id);
});

test("when follows the context keys and settings as VS Code's menus do", () => {
  assert.equal(when("talpyDen.needsYou", { "talpyDen.needsYou": true }, none), true);
  assert.equal(when("talpyDen.needsYou", { "talpyDen.needsYou": false }, none), false);
  assert.equal(when("talpyDen.needsYou", {}, none), false, "a key not set: false");
  assert.equal(when("!talpyDen.needsYou", {}, none), true);
  assert.equal(when("talpyDen.hidden.chats", { "talpyDen.hidden.chats": true }, none), true);
  const playful = "config.talpyDen.showPet && talpyDen.talpyLevel == 'playful'";
  assert.equal(when(playful, { "talpyDen.talpyLevel": "playful" }, settingsOf({ showPet: true })), true);
  assert.equal(when(playful, { "talpyDen.talpyLevel": "quiet" }, settingsOf({ showPet: true })), false);
  assert.equal(when(playful, { "talpyDen.talpyLevel": "playful" }, settingsOf({ showPet: false })), false);
  assert.equal(when(playful, {}, settingsOf({ showPet: true })), false, "no view yet: no level");
  // || under &&, as VS Code's parser binds them; == 'v' against a key's value
  assert.equal(when("a || b && c", { a: true }, none), true);
  assert.equal(when("a || b && c", { b: true }, none), false);
  assert.equal(when("activeWebviewPanelId == 'talpyDen.chat'", { activeWebviewPanelId: "talpyDen.chat" }, none), true);
  assert.equal(when("activeWebviewPanelId == 'talpyDen.chat'", { activeWebviewPanelId: "other" }, none), false);
  // (loosely, as VS Code's ContextKeyEqualsExpr compares: a key's 1 is '1')
  assert.equal(when("count == '1'", { count: 1 }, none), true);
  assert.equal(when("count == '1'", { count: 2 }, none), false);
  // the … menu as VS Code's view menu shows it, by the window's context and the settings: a submenu's label, then its
  // commands (the app's check on a level's)
  const title = (m: MenuShown): unknown => (m.submenu ? [m.title, m.submenu.map(title)] : m.checked === undefined ? m.title : `${m.checked ? "(•)" : "( )"} ${m.title}`);
  const menu = (context: Record<string, unknown>, settings: HostSettings) => viewTitle(context, settings).menu.map((group) => group.map(title));
  const levels = (picked: string) => ["Playful", "Quiet", "Still"].map((l) => `${l === picked ? "(•)" : "( )"} Make Talpy ${l}`);
  assert.deepEqual(menu({ "talpyDen.talpyLevel": "quiet" }, settingsOf({ showPet: true })), [
    [["Talpy: Quiet", levels("Quiet")]],
    ["Open Usage Page on claude.ai"],
    [["Agents", ["Agents…", "Add Agent…", "Default Agent…"]]],
  ]);
  assert.deepEqual(menu({ "talpyDen.talpyLevel": "still" }, settingsOf({ showPet: true }))[0], [["Talpy: Still", levels("Still")]], "still: no games either");
  assert.deepEqual(menu({ "talpyDen.needsYou": true, "talpyDen.hidden.chats": true, "talpyDen.hidden.projects": true, "talpyDen.talpyLevel": "playful" },
    settingsOf({ showPet: true }))[0], [
    "Show Hidden Chats Again", "Show Hidden Projects Again", "Go to the Chat That Needs You",
    ["Games", ["Play Peekaboo with Talpy", "Run with Talpy", "Dig with Talpy"]], ["Talpy: Playful", levels("Playful")],
  ]);
  assert.deepEqual(menu({ "talpyDen.talpyLevel": "playful" }, settingsOf({ showPet: false }))[0], ["Open Usage Page on claude.ai"],
    "no pet: no games and no level (an empty group isn't drawn)");
  // Set Up Claude's Plan Usage Bars… only while an account's plan usage is missing or old (windowView's usageBarsWanted)
  assert.deepEqual(menu({ "talpyDen.usageBarsWanted": true }, settingsOf({ showPet: false }))[0], ["Set Up Claude's Plan Usage Bars…", "Open Usage Page on claude.ai"]);
  assert.deepEqual(menu({ "talpyDen.usageBarsWanted": false }, settingsOf({ showPet: false }))[0], ["Open Usage Page on claude.ai"]);
  // no Claude on any machine shown (windowView's noClaude): the menu has nothing of claude.ai's
  assert.deepEqual(menu({ "talpyDen.noClaude": true }, settingsOf({ showPet: false })), [[["Agents", ["Agents…", "Add Agent…", "Default Agent…"]]]]);
  // the palette: a hidden kind's Show … Again only while something is hidden, as its commandPalette entry says; Go to
  // the Chat That Needs You and the games always, as VS Code's palette has them (no entry of theirs)
  const shown = (context: Record<string, unknown>) => shownCommands(context, settingsOf({ showPet: false }), false).map((c) => c.id);
  assert.ok(!shown({}).includes("talpyDen.showRemoved"));
  assert.ok(shown({ "talpyDen.hidden.chats": true }).includes("talpyDen.showRemoved"));
  for (const id of ["talpyDen.nextChat", "talpyDen.playPeekaboo", "talpyDen.talpyPlayful", "talpyDen.talpyQuiet", "talpyDen.talpyStill",
                    "talpyDen.addAgent", "talpyDen.addAccount"]) {
    assert.ok(shown({ "talpyDen.noClaude": true }).includes(id), id);
  }
  // what acts on Claude alone: not in the palette either while no machine shown has it; there till one is checked
  for (const id of ["talpyDen.setupUsageBars", "talpyDen.removeUsageBars", "talpyDen.openUsagePage", "talpyDen.answerPermissions", "talpyDen.liveMode",
                    "talpyDen.switchAccount", "talpyDen.accounts"]) {
    assert.deepEqual([{ "talpyDen.noClaude": true }, { "talpyDen.noClaude": false }, {}].map((c) => shown(c).includes(id)), [false, true, true], id);
  }
});

// Switch Dashboard and Chat Area first (VS Code's layout control for its side bar has VS Code's layout-sidebar-left: the
// app's window has no VS Code title bar to hold it), then VS Code's view title buttons
test("the toolbar has VS Code's view title buttons in their order, Switch Dashboard and Chat Area first", () => {
  const { toolbar } = viewTitle({}, none);
  assert.deepEqual(toolbar.map((c) => [c.id, c.title, c.icon]), [
    ["talpyDen.app.switchView", "Switch Dashboard and Chat Area", "layout-sidebar-left"],
    ["talpyDen.findChat", "Find a Chat…", "search"],
    ["talpyDen.pickHosts", "Show SSH Hosts and Containers…", "server"],
    ["talpyDen.refresh", "Refresh", "refresh"],
    ["talpyDen.openSettings", "Open Settings", "gear"],
  ]);
});

test("Talpy Chat's commands show only with a chat window in front", () => {
  const chat = (shown: AppCommand[]) => shown.filter((c) => c.category === "Talpy Chat").map((c) => c.id);
  assert.deepEqual(chat(shownCommands({}, none, false)), []);
  assert.deepEqual(chat(shownCommands({}, none, true)), Object.keys(CHAT_KEYS));
  // (the rest the same in both)
  const den = (shown: AppCommand[]) => shown.filter((c) => c.category === "Talpy Den").map((c) => c.id);
  assert.deepEqual(den(shownCommands({}, none, true)), den(shownCommands({}, none, false)));
});

test("a command runs its session call or its app action; the app's actions do what VS Code's commands do", async () => {
  const calls: SessionCall[] = [];
  const done: string[] = [];
  const actions = Object.fromEntries((["openSettings", "showLog", "setUpUsageBars", "removeUsageBars", "openUsagePage",
    "setUpAgain", "showDashboard", "quit", "switchView", "about"] as AppAction[]).map((a) => [a, () => void done.push(a)])) as Record<AppAction, () => void>;
  const run = async (c: SessionCall) => void calls.push(c);
  assert.equal(await runAppCommand("talpyDen.findChat", run, actions), true);
  assert.equal(await runAppCommand("talpyDen.chat.find", run, actions), true);
  assert.equal(await runAppCommand("talpyDen.app.quit", run, actions), true);
  assert.equal(await runAppCommand("talpyDen.app.switchView", run, actions), true);
  assert.equal(await runAppCommand("talpyDen.app.about", run, actions), true);
  assert.equal(await runAppCommand("talpyDen.openInEditor", run, actions), false, "VS Code's only");
  assert.deepEqual([calls, done], [[{ call: "findChat" }, { call: "chatKey", key: "find" }], ["quit", "switchView", "about"]]);
  // a call or an action that fails: the command fails with it, for the one who ran it to say (VS Code's words)
  await assert.rejects(runAppCommand("talpyDen.refresh", async () => {
    throw new Error("the core went");
  }, actions), /the core went/);
  await assert.rejects(runAppCommand("talpyDen.showLog", run, { ...actions, showLog: () => Promise.reject(new Error("the log is gone")) }),
    /the log is gone/);
  assert.equal(commandFailed(commandName(byId("talpyDen.refresh"))), "Command 'Talpy Den: Refresh' resulted in an error");
  // (the tray's items run session calls: each the command it is)
  assert.equal(commandOfCall({ call: "newChat" })?.id, "talpyDen.newChat");
  assert.equal(commandOfCall({ call: "nextChat" })?.id, "talpyDen.nextChat");
  assert.equal(commandOfCall({ call: "nextChat", needsYou: true })?.id, "talpyDen.talpyChatNeedsYou");
  assert.equal(commandOfCall({ call: "newChatHere" }), undefined);
  // what the app's host does for the actions VS Code's extension does itself
  const urls: string[] = [];
  const asked: string[] = [];
  const made = appActions({
    openSettings: () => void asked.push("settings"),
    showLog: () => void asked.push("log"),
    openExternal: async (url) => {
      urls.push(url);
      return true;
    },
    setUpUsageBars: (remove) => void asked.push(remove ? "remove bars" : "bars"),
    setUpAgain: () => void asked.push("again"),
    showDashboard: () => void asked.push("dashboard"),
    quit: () => void asked.push("quit"),
    switchView: () => void asked.push("switch"),
    about: () => void asked.push("about"),
  });
  for (const a of Object.keys(made) as AppAction[]) made[a]();
  assert.deepEqual(urls, ["https://claude.ai/settings/usage"]);
  assert.deepEqual(asked, ["settings", "log", "bars", "remove bars", "again", "dashboard", "quit", "switch", "about"]);
});
