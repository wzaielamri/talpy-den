// The app's commands: its command menu (VS Code's command palette), the dashboard's toolbar (VS Code's view title
// buttons) and its … menu (VS Code's view menu). They are VS Code's, as vscode/package.json contributes them: each by its
// id, title and category, word for word (core/test/commands.test.ts reads them there), shown by VS Code's when clauses,
// in VS Code's groups and order, each running what extension.ts runs for it: the session's call (SESSION_COMMANDS,
// which extension.ts registers from), or what VS Code's extension does itself, done the app's way (appActions). Then
// four of the app's own: Switch Dashboard and Chat Area (the dashboard's window's three views: the toolbar's
// first button, VS Code's layout-sidebar-left, where VS Code has its side bar's toggle in its title bar's layout
// controls; its key Ctrl+B, keys.mjs's "area", in the dashboard's window), Set Up Talpy Den Again…, Show Talpy Den
// and Quit Talpy Den. Six stay VS Code's (VSCODE_ONLY).
// - The … menu's submenus are VS Code's too (APP_SUBMENUS: package.json's contributes.submenus): Games, Accounts, and
//   Talpy's level, the one picked checked in the app (VS Code's label says it).
// - when: the palette's clause (package.json's commandPalette entry; none: always shown, as VS Code's palette shows a
//   command with none). menuWhen: the view menu's (view/title's, without its view == talpyDen.view: the dashboard is
//   the view). Talpy Chat's have neither: they show with a chat window in front (VS Code's activeWebviewPanelId ==
//   'talpyDen.chat' || view.talpyDen.chatView.visible means a chat's tab in front, which in the app is its window).
// - The context keys are the window's (WindowView.context: talpyDen.needsYou, talpyDen.hidden.<kind>), config.talpyDen.<k>
//   the settings', as VS Code's context keys read them.

import type { HostSettings } from "../host";
import type { SessionCall } from "../session";
import { CHAT_KEYS } from "../shared/pane";

// What the app does itself for a command (VS Code's extension does these through VS Code), and the app's own
export type AppAction = "openSettings" | "showLog" | "setUpUsageBars" | "removeUsageBars" | "openUsagePage"
  | "setUpAgain" | "showDashboard" | "quit" | "switchView" | "about";

export interface AppCommand {
  id: string; // VS Code's command id where VS Code has it; the app's own: "talpyDen.app.<name>"
  title: string; // VS Code's, word for word
  category: "Talpy Den" | "Talpy Chat";
  run: SessionCall | { app: AppAction };
  when?: string; // the palette's: VS Code's commandPalette clause
  menuWhen?: string; // the toolbar's and the … menu's: VS Code's view/title clause, without its view == talpyDen.view
  icon?: string; // a toolbar button's codicon, as package.json names it in its icon (a menu's item shows none)
  toolbar?: number; // its place in the toolbar (view/title's "navigation@n")
  menu?: string; // its group in the … menu, and its order in it (view/title's "1_view@6")
}

// One of VS Code's submenus in its view menu (package.json's contributes.submenus, put in view/title with its own when
// and group), the app's … menu's too: its label, its view clause (without view == talpyDen.view) and its place, and
// its commands, each with its group and order in it (package.json's menus.<id>); checkedWhen: the app's check on one
// (VS Code's menus can't check an extension's item: its label says what's picked instead)
export interface AppSubmenu {
  id: string;
  label: string;
  menuWhen?: string;
  menu: string;
  items: { id: string; menu: string; checkedWhen?: string }[];
}

// The address VS Code's Open Usage Page on claude.ai opens
export const USAGE_PAGE = "https://claude.ai/settings/usage";

// VS Code's command id → the session's call it runs (extension.ts registers these from it). With the games' old id,
// which still starts either (a keybinding to it goes on working; not in package.json)
export const SESSION_COMMANDS: Record<string, SessionCall> = {
  "talpyDen.switchAccount": { call: "switchAccount" },
  "talpyDen.accounts": { call: "accounts" },
  "talpyDen.addAccount": { call: "addAccount" },
  "talpyDen.agents": { call: "agents" },
  "talpyDen.addAgent": { call: "addAgent" },
  "talpyDen.defaultAgent": { call: "defaultAgent" },
  "talpyDen.nextChat": { call: "nextChat" },
  "talpyDen.talpyChatNeedsYou": { call: "nextChat", needsYou: true },
  // Talpy Chat's keys (keys.mjs): each a command, to the chat in front
  ...Object.fromEntries(Object.entries(CHAT_KEYS).map(([id, key]): [string, SessionCall] => [id, { call: "chatKey", key }])),
  "talpyDen.allowOldest": { call: "answerOldest", decision: "allow" },
  "talpyDen.denyOldest": { call: "answerOldest", decision: "deny" },
  "talpyDen.refresh": { call: "refresh" },
  "talpyDen.forgetRecapHistory": { call: "forgetRecapHistory" },
  "talpyDen.oldChats": { call: "oldChats" },
  "talpyDen.pickHosts": { call: "pickHosts" },
  "talpyDen.hideThisComputer": { call: "hideThisComputer" },
  "talpyDen.showThisComputer": { call: "showThisComputer" },
  "talpyDen.newChat": { call: "newChat" },
  "talpyDen.findChat": { call: "findChat" },
  "talpyDen.showRemoved": { call: "showHidden", kind: "chats" },
  "talpyDen.showHiddenPlans": { call: "showHidden", kind: "plans" },
  "talpyDen.showHiddenMemories": { call: "showHidden", kind: "memories" },
  "talpyDen.showHiddenProjects": { call: "showHidden", kind: "projects" },
  "talpyDen.runWithTalpy": { call: "play", game: "run" },
  "talpyDen.digWithTalpy": { call: "play", game: "dig" },
  "talpyDen.playPeekaboo": { call: "play", game: "peekaboo" },
  "talpyDen.playWithTalpy": { call: "play" },
  "talpyDen.talpyPlayful": { call: "setTalpyLevel", level: "playful" },
  "talpyDen.talpyQuiet": { call: "setTalpyLevel", level: "quiet" },
  "talpyDen.talpyStill": { call: "setTalpyLevel", level: "still" },
  // (Playful Talpy's, from before there were levels: a keybinding to them goes on working; not in package.json)
  "talpyDen.playfulOn": { call: "setTalpyLevel", level: "playful" },
  "talpyDen.playfulOff": { call: "setTalpyLevel", level: "quiet" },
  "talpyDen.toggleDemo": { call: "toggleDemo" },
  "talpyDen.answerPermissions": { call: "answerPermissions" },
  "talpyDen.liveMode": { call: "liveMode" },
  "talpyDen.dictationModels": { call: "dictationModels" },
  "talpyDen.suggestHiddenReplies": { call: "suggestHiddenReplies" },
};

// VS Code's commands the app hasn't, and why
export const VSCODE_ONLY: Readonly<Record<string, string>> = {
  "talpyDen.openInEditor": "the app's dashboard is a window of its own",
  "talpyDen.sendPlanFeedback": "plan comments stay VS Code's (spec)",
  "talpyDen.planComment.add": "plan comments stay VS Code's (spec)",
  "talpyDen.planComment.delete": "plan comments stay VS Code's (spec)",
  "talpyDen.openTalpyChat": "the app's chats are in its own window, not beside an editor",
  "talpyDen.chatOpenInEditor": "the app's chats have windows of their own and tiles of the chat area",
  "talpyDen.chatViewNewChat": "the app's chats have windows of their own and tiles of the chat area",
  "talpyDen.chatMoveToSideBar": "the app's chats have windows of their own and tiles of the chat area",
};

type Extra = Pick<AppCommand, "when" | "menuWhen" | "icon" | "toolbar" | "menu">;
const den = (id: string, title: string, run: AppCommand["run"], extra: Extra = {}): AppCommand => ({ id, title, category: "Talpy Den", run, ...extra });
const session = (id: string, title: string, extra: Extra = {}): AppCommand => den(id, title, SESSION_COMMANDS[id], extra);
const app = (id: string, title: string, action: AppAction, extra: Extra = {}): AppCommand => den(id, title, { app: action }, extra);
// (the games: with the pets shown and Talpy playful; the context key is how lively he is as the settings say it, an
// old Playful Talpy's too: windowView.ts)
const PLAYFUL = "config.talpyDen.showPet && talpyDen.talpyLevel == 'playful'";
const levelIs = (level: string) => `talpyDen.talpyLevel == '${level}'`;

// Talpy Chat's, as package.json lists them (their titles there; their ids CHAT_KEYS')
const CHAT_TITLES: Record<string, string> = {
  "talpyDen.chat.sendNow": "Send Now",
  "talpyDen.chat.sendWhenTurnEnds": "Send When This Turn Ends",
  "talpyDen.chat.sendInBackground": "Send, Go On in the Background",
  "talpyDen.chat.clear": "Clear the Reply Box",
  "talpyDen.chat.stop": "Stop the Turn",
  "talpyDen.chat.reply1": "Suggested Reply 1",
  "talpyDen.chat.reply2": "Suggested Reply 2",
  "talpyDen.chat.reply3": "Suggested Reply 3",
  "talpyDen.chat.reply4": "Suggested Reply 4",
  "talpyDen.chat.allow": "Allow Once (Questions: Send Answers)",
  "talpyDen.chat.alwaysAllow": "Always Allow",
  "talpyDen.chat.deny": "Deny…",
  "talpyDen.chat.previousPrompt": "Your Previous Message",
  "talpyDen.chat.nextPrompt": "Your Next Message",
  "talpyDen.chat.showChat": "Show the Chat Tab",
  "talpyDen.chat.showSteps": "Show the Steps Tab",
  "talpyDen.chat.showReview": "Show the Review Tab",
  "talpyDen.chat.toggleTasks": "Show or Hide the Chat's Tasks",
  "talpyDen.chat.copyLastReply": "Copy the Last Reply",
  "talpyDen.chat.find": "Find in the Chat",
  "talpyDen.chat.foldAll": "Unfold or Fold Long Messages",
  "talpyDen.chat.toggleBookmark": "Bookmark the Message",
  "talpyDen.chat.bookmarks": "Show or Hide the Chat's Bookmarks",
  "talpyDen.chat.previousBookmark": "Go to the Previous Bookmark",
  "talpyDen.chat.nextBookmark": "Go to the Next Bookmark",
  "talpyDen.chat.openWindow": "Open Its Window",
  "talpyDen.chat.keys": "Keys",
};

// (VS Code runs on Windows too, where no chat can be started yet: its isWindows; the app has no such key, so they show)
const NOT_WINDOWS = { when: "!isWindows" };
// (what acts on Claude alone isn't offered while no machine shown has it: windowView.ts's noClaude, unset till one is checked)
const WITH_CLAUDE = { when: "!talpyDen.noClaude" };

// In package.json's order, then the app's own
export const APP_COMMANDS: readonly AppCommand[] = [
  session("talpyDen.refresh", "Refresh", { icon: "refresh", toolbar: 3 }),
  session("talpyDen.pickHosts", "Show SSH Hosts and Containers…", { icon: "server", toolbar: 2 }),
  session("talpyDen.newChat", "New Chat…", NOT_WINDOWS),
  session("talpyDen.findChat", "Find a Chat…", { icon: "search", toolbar: 1 }),
  session("talpyDen.nextChat", "Go to the Chat That Needs You", { menuWhen: "talpyDen.needsYou", menu: "1_view@7" }),
  session("talpyDen.talpyChatNeedsYou", "Talpy Chat with the Chat That Needs You"),
  session("talpyDen.showRemoved", "Show Hidden Chats Again", { when: "talpyDen.hidden.chats", menuWhen: "talpyDen.hidden.chats", menu: "1_view@2" }),
  session("talpyDen.showHiddenPlans", "Show Hidden Plans Again", { when: "talpyDen.hidden.plans", menuWhen: "talpyDen.hidden.plans", menu: "1_view@3" }),
  session("talpyDen.showHiddenMemories", "Show Hidden Memories Again",
    { when: "talpyDen.hidden.memories", menuWhen: "talpyDen.hidden.memories", menu: "1_view@4" }),
  session("talpyDen.showHiddenProjects", "Show Hidden Projects Again",
    { when: "talpyDen.hidden.projects", menuWhen: "talpyDen.hidden.projects", menu: "1_view@5" }),
  // (one or the other: Hide while an SSH host or a container shows, Show while this computer is hidden)
  session("talpyDen.hideThisComputer", "Hide This Computer",
    { when: "talpyDen.canHideThisComputer", menuWhen: "talpyDen.canHideThisComputer", menu: "1_view@6" }),
  session("talpyDen.showThisComputer", "Show This Computer",
    { when: "talpyDen.thisComputerHidden", menuWhen: "talpyDen.thisComputerHidden", menu: "1_view@6" }),
  app("talpyDen.setupUsageBars", "Set Up Claude's Plan Usage Bars…", "setUpUsageBars", { ...WITH_CLAUDE, menuWhen: "talpyDen.usageBarsWanted", menu: "2_usage@1" }),
  app("talpyDen.removeUsageBars", "Remove Claude's Plan Usage Status-Line Snippet…", "removeUsageBars", WITH_CLAUDE),
  app("talpyDen.openUsagePage", "Open Usage Page on claude.ai", "openUsagePage", { ...WITH_CLAUDE, menuWhen: WITH_CLAUDE.when, menu: "2_usage@2" }),
  session("talpyDen.playPeekaboo", "Play Peekaboo with Talpy"),
  session("talpyDen.runWithTalpy", "Run with Talpy"),
  session("talpyDen.digWithTalpy", "Dig with Talpy"),
  // (Make Talpy …, not "Quiet Talpy": "quit" in the command menu would find that first, by its words, before Quit Talpy Den)
  session("talpyDen.talpyPlayful", "Make Talpy Playful"),
  session("talpyDen.talpyQuiet", "Make Talpy Quiet"),
  session("talpyDen.talpyStill", "Make Talpy Still"),
  app("talpyDen.openSettings", "Open Settings", "openSettings", { icon: "gear", toolbar: 4 }),
  session("talpyDen.toggleDemo", "Toggle Demo Data (for Screenshots)"),
  app("talpyDen.showLog", "Show Log", "showLog"),
  session("talpyDen.answerPermissions", "Answer Claude's Permission Prompts from Talpy Den…", WITH_CLAUDE),
  session("talpyDen.liveMode", "Live Mode for Claude's Chats…", WITH_CLAUDE),
  session("talpyDen.dictationModels", "Dictation Models…"),
  session("talpyDen.suggestHiddenReplies", "Suggest Hidden Replies Again"),
  session("talpyDen.switchAccount", "Default Claude Account…", WITH_CLAUDE),
  session("talpyDen.forgetRecapHistory", "Delete the Recap's Saved History…"),
  session("talpyDen.oldChats", "Old Chats"),
  session("talpyDen.agents", "Agents…", NOT_WINDOWS),
  session("talpyDen.addAgent", "Add Agent…", NOT_WINDOWS),
  session("talpyDen.defaultAgent", "Default Agent…", NOT_WINDOWS),
  session("talpyDen.accounts", "Claude Accounts…", WITH_CLAUDE),
  session("talpyDen.addAccount", "Add Claude Account…"),
  session("talpyDen.allowOldest", "Allow the Oldest Prompt"),
  session("talpyDen.denyOldest", "Deny the Oldest Prompt"),
  ...Object.entries(CHAT_TITLES).map(([id, title]): AppCommand => ({ id, title, category: "Talpy Chat", run: SESSION_COMMANDS[id] })),
  app("talpyDen.app.switchView", "Switch Dashboard and Chat Area", "switchView", { icon: "layout-sidebar-left", toolbar: 0 }),
  app("talpyDen.app.setUpAgain", "Set Up Talpy Den Again…", "setUpAgain"),
  app("talpyDen.app.showDashboard", "Show Talpy Den", "showDashboard"),
  app("talpyDen.app.about", "About Talpy Den", "about"),
  app("talpyDen.app.quit", "Quit Talpy Den", "quit"),
];

// Talpy's level, picked in a submenu whose label says the one now: Make Talpy Playful, Quiet or Still
const LEVEL_ITEMS = (["playful", "quiet", "still"] as const).map((level, i) => ({
  id: `talpyDen.talpy${level[0].toUpperCase()}${level.slice(1)}`, menu: `1_level@${i + 1}`, checkedWhen: levelIs(level),
}));

// In package.json's order: the games (with the pets shown and Talpy playful), then Talpy's level (with the pets shown),
// one submenu for each level, the one shown by its clause
export const APP_SUBMENUS: readonly AppSubmenu[] = [
  { id: "talpyDen.games", label: "Games", menuWhen: PLAYFUL, menu: "1_view@8",
    items: [{ id: "talpyDen.playPeekaboo", menu: "1_games@1" }, { id: "talpyDen.runWithTalpy", menu: "1_games@2" },
            { id: "talpyDen.digWithTalpy", menu: "1_games@3" }] },
  // (the agents' three under one, as Games)
  { id: "talpyDen.agentsMenu", label: "Agents", menuWhen: NOT_WINDOWS.when, menu: "3_agents@1",
    items: [{ id: "talpyDen.agents", menu: "1_agents@1" }, { id: "talpyDen.addAgent", menu: "1_agents@2" },
            { id: "talpyDen.defaultAgent", menu: "1_agents@3" }] },
  ...(["Playful", "Quiet", "Still"] as const).map((word): AppSubmenu => ({
    id: `talpyDen.talpy.${word.toLowerCase()}`, label: `Talpy: ${word}`, menuWhen: `config.talpyDen.showPet && ${levelIs(word.toLowerCase())}`,
    menu: "1_view@9", items: LEVEL_ITEMS,
  })),
];

// ---------------------------------------------------------------- when

type Token = { kind: "key"; name: string } | { kind: "string"; value: string } | { kind: "op"; op: "!" | "&&" | "||" | "==" };

function tokens(clause: string): Token[] {
  const out: Token[] = [];
  const re = /\s*(?:(&&|\|\||==|!)|'([^']*)'|([A-Za-z_][\w.-]*))/y;
  let at = 0;
  while (at < clause.length) {
    if (/^\s*$/.test(clause.slice(at))) break;
    re.lastIndex = at;
    const m = re.exec(clause);
    if (!m) throw new Error(`when: "${clause}" has what its subset doesn't take, at ${at}`);
    at = re.lastIndex;
    if (m[1]) out.push({ kind: "op", op: m[1] as "!" | "&&" | "||" | "==" });
    else if (m[2] !== undefined) out.push({ kind: "string", value: m[2] });
    else out.push({ kind: "key", name: m[3] });
  }
  return out;
}

// A key's value: a context key's, or config.talpyDen.<k>, the setting's
function valueOf(name: string, context: Record<string, unknown>, settings: HostSettings): unknown {
  const config = /^config\.talpyDen\.(.+)$/.exec(name);
  return config ? settings.get<unknown>(config[1], undefined) : context[name];
}

// Whether VS Code's when clause holds, on the subset its clauses here use: a key (true when its value is truthy), !key,
// config.talpyDen.<k>, key == 'v' (loosely, as VS Code compares), &&, and || (looser than &&, as VS Code parses them).
// Throws on anything else
export function when(clause: string, context: Record<string, unknown>, settings: HostSettings): boolean {
  const list = tokens(clause);
  let i = 0;
  const fail = (why: string): never => {
    throw new Error(`when: "${clause}": ${why}`);
  };
  const term = (): boolean => {
    const t = list[i++];
    if (!t) return fail("a key is missing");
    if (t.kind === "op" && t.op === "!") {
      const k = list[i++];
      if (k?.kind !== "key") return fail("! takes a key");
      return !valueOf(k.name, context, settings);
    }
    if (t.kind !== "key") return fail("a key is missing");
    const value = valueOf(t.name, context, settings);
    const next = list[i];
    if (next?.kind === "op" && next.op === "==") {
      const v = list[i + 1];
      if (v?.kind !== "string") return fail("== takes a 'value'");
      i += 2;
      // (as VS Code's ContextKeyEqualsExpr: loosely, a key's true or 1 equal to 'true' or '1')
      // eslint-disable-next-line eqeqeq
      return value == v.value;
    }
    return !!value;
  };
  const and = (): boolean => {
    let held = term();
    while (list[i]?.kind === "op" && (list[i] as { op: string }).op === "&&") {
      i++;
      held = term() && held;
    }
    return held;
  };
  if (!list.length) fail("it's empty");
  let held = and();
  while (list[i]?.kind === "op" && (list[i] as { op: string }).op === "||") {
    i++;
    held = and() || held;
  }
  if (i !== list.length) fail("it goes on past its end");
  return held;
}

// ---------------------------------------------------------------- what shows

// The command menu's commands for a window: those its palette clause allows; Talpy Chat's with a chat window in front
export function shownCommands(context: Record<string, unknown>, settings: HostSettings, chatInFront: boolean): AppCommand[] {
  return APP_COMMANDS.filter((c) => (c.category === "Talpy Chat" ? chatInFront : c.when === undefined || when(c.when, context, settings)));
}

const groupOf = (menu: string) => menu.split("@")[0];
const orderOf = (menu: string) => Number(menu.split("@")[1] ?? 0);

// An item of the … menu: a command (checked: the app's check on it, where its submenu has one), or a submenu (its id
// and label) with its commands, its groups one after the other
export interface MenuShown { id: string; title: string; command?: AppCommand; checked?: boolean; submenu?: MenuShown[] }

// (VS Code's compareMenuItems: the groups by name, their items by order, then title)
function inGroups<T extends { menu: string; title: string }>(items: T[]): T[][] {
  const groups = [...new Set(items.map((i) => groupOf(i.menu)))].sort((a, b) => a.localeCompare(b));
  return groups.map((g) => items.filter((i) => groupOf(i.menu) === g)
    .sort((a, b) => orderOf(a.menu) - orderOf(b.menu) || a.title.localeCompare(b.title)));
}

// The dashboard's toolbar and its … menu, as VS Code's view title shows them: the buttons by their place; the menu's
// groups by name, their commands and submenus by order, then title (VS Code's compareMenuItems), each shown by its view
// clause (a group with none shown isn't drawn, nor a submenu with no command)
export function viewTitle(context: Record<string, unknown>, settings: HostSettings): { toolbar: AppCommand[]; menu: MenuShown[][] } {
  const shows = (clause: string | undefined) => clause === undefined || when(clause, context, settings);
  const toolbar = APP_COMMANDS.filter((c) => c.toolbar !== undefined && shows(c.menuWhen)).sort((a, b) => a.toolbar! - b.toolbar!);
  const commands = APP_COMMANDS.filter((c) => c.menu !== undefined && shows(c.menuWhen))
    .map((c) => ({ menu: c.menu!, title: c.title, shown: { id: c.id, title: c.title, command: c } as MenuShown }));
  const submenus = APP_SUBMENUS.filter((m) => shows(m.menuWhen)).map((m) => {
    const items = m.items.flatMap((i) => {
      const command = commandOf(i.id);
      return command ? [{ menu: i.menu, title: command.title, shown: {
        id: command.id, title: command.title, command, ...(i.checkedWhen ? { checked: when(i.checkedWhen, context, settings) } : {}),
      } as MenuShown }] : [];
    });
    return { menu: m.menu, title: m.label, shown: { id: m.id, title: m.label, submenu: inGroups(items).flat().map((i) => i.shown) } as MenuShown };
  }).filter((m) => m.shown.submenu!.length > 0);
  const menu = inGroups([...commands, ...submenus]).map((group) => group.map((i) => i.shown));
  return { toolbar, menu };
}

// ---------------------------------------------------------------- the command menu's history

// How many commands the history keeps (VS Code's workbench.commandPalette.history: 50)
export const HISTORY_MAX = 50;

// The history once id ran from the menu, the last first (as VS Code's command history): first, once, HISTORY_MAX at most
export function remember(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, HISTORY_MAX);
}

// ---------------------------------------------------------------- what runs

// The app's command of an id (none: the app has no such command)
export function commandOf(id: string): AppCommand | undefined {
  return APP_COMMANDS.find((c) => c.id === id);
}

// A command's name as VS Code's palette shows it: "Category: Title"
export function commandName(command: AppCommand): string {
  return `${command.category}: ${command.title}`;
}

// The command a session call is (the tray's items run theirs: New Chat…, Find a Chat…)
export function commandOfCall(call: SessionCall): AppCommand | undefined {
  const said = JSON.stringify(call);
  return APP_COMMANDS.find((c) => !("app" in c.run) && JSON.stringify(c.run) === said);
}

// What VS Code's palette says when a command it ran failed (vs/platform/quickinput's canNotRun), name: the command's
// "Category: Title" (an item with no command: its own label), with the error's message as the detail; one run from a
// toolbar or a menu is said by the error's message, as a toast
export function commandFailed(name: string): string {
  return `Command '${name}' resulted in an error`;
}

// What happens when an action or a call runs: done when it's done, failed when it failed
export type Running = Promise<unknown> | void;

// A command by its id, run: its session call (run), or its app action; done once it is (it throws as they do, for the
// one who ran it to say). False: the app has no such command
export async function runAppCommand(id: string, run: (call: SessionCall) => Running, actions: Readonly<Record<AppAction, () => Running>>): Promise<boolean> {
  const command = commandOf(id);
  if (!command) return false;
  await ("app" in command.run ? actions[command.run.app]() : run(command.run));
  return true;
}

// What the app's host and shell do for the app's actions (the app's Open Settings is the tray's: its host's)
export interface ActionPorts {
  openSettings(): Running;
  showLog(): Running;
  openExternal(url: string): Promise<boolean>;
  setUpUsageBars(remove: boolean): Running;
  setUpAgain(): Running;
  showDashboard(): Running;
  quit(): Running;
  switchView(): Running; // the host's (AppHost.switchView)
  about(): Running; // About Talpy Den (about.ts showAbout)
}

// Each action as VS Code's extension does it: Open Usage Page opens claude.ai's usage page in the browser. Each done
// when its work is, failed as it fails
export function appActions(p: ActionPorts): Record<AppAction, () => Running> {
  return {
    openSettings: () => p.openSettings(),
    showLog: () => p.showLog(),
    setUpUsageBars: () => p.setUpUsageBars(false),
    removeUsageBars: () => p.setUpUsageBars(true),
    openUsagePage: () => p.openExternal(USAGE_PAGE),
    setUpAgain: () => p.setUpAgain(),
    showDashboard: () => p.showDashboard(),
    quit: () => p.quit(),
    switchView: () => p.switchView(),
    about: () => p.about(),
  };
}
