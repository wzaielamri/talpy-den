// The app's commands: its command menu (VS Code's command palette), the dashboard's toolbar (VS Code's view title
// buttons) and its … menu (VS Code's view menu). They are VS Code's, as vscode/package.json contributes them: each by its
// id, title and category, word for word (core/test/commands.test.ts reads them there), shown by VS Code's when clauses,
// in VS Code's groups and order, each running what extension.ts runs for it: the session's call (SESSION_COMMANDS,
// which extension.ts registers from), or what VS Code's extension does itself, done the app's way (appActions). Then
// four of the app's own: Switch Dashboard and Chat Area (the dashboard's window's three views, Task 19b: the toolbar's
// first button, VS Code's layout-sidebar-left, where VS Code has its side bar's toggle in its title bar's layout
// controls; its key Ctrl+B, keys.mjs's "area", in the dashboard's window), Set Up Talpy Den Again…, Show Talpy Den
// and Quit Talpy Den. Four stay VS Code's (VSCODE_ONLY).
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
export type AppAction = "openSettings" | "showLog" | "setUpUsageBars" | "removeUsageBars" | "openUsagePage" | "playfulOn" | "playfulOff"
  | "setUpAgain" | "showDashboard" | "quit" | "switchView";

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

// The address VS Code's Open Usage Page on claude.ai opens
export const USAGE_PAGE = "https://claude.ai/settings/usage";

// VS Code's command id → the session's call it runs (extension.ts registers these from it). With the games' old id,
// which still starts either (a keybinding to it goes on working; not in package.json)
export const SESSION_COMMANDS: Record<string, SessionCall> = {
  "talpyDen.switchAccount": { call: "switchAccount" },
  "talpyDen.accounts": { call: "accounts" },
  "talpyDen.addAccount": { call: "addAccount" },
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
};

type Extra = Pick<AppCommand, "when" | "menuWhen" | "icon" | "toolbar" | "menu">;
const den = (id: string, title: string, run: AppCommand["run"], extra: Extra = {}): AppCommand => ({ id, title, category: "Talpy Den", run, ...extra });
const session = (id: string, title: string, extra: Extra = {}): AppCommand => den(id, title, SESSION_COMMANDS[id], extra);
const app = (id: string, title: string, action: AppAction, extra: Extra = {}): AppCommand => den(id, title, { app: action }, extra);
const PETS = "config.talpyDen.showPet && config.talpyDen.playfulTalpy";

// Talpy Chat's, as package.json lists them (their titles there; their ids CHAT_KEYS')
const CHAT_TITLES: Record<string, string> = {
  "talpyDen.chat.sendNow": "Send Now",
  "talpyDen.chat.sendWhenTurnEnds": "Send When This Turn Ends",
  "talpyDen.chat.sendInBackground": "Send, Go On in the Background",
  "talpyDen.chat.clear": "Clear the Reply Box",
  "talpyDen.chat.stop": "Stop What Claude Is Doing",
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
  "talpyDen.chat.copyLastReply": "Copy Claude's Last Reply",
  "talpyDen.chat.find": "Find in the Chat",
  "talpyDen.chat.foldAll": "Unfold or Fold Long Messages",
  "talpyDen.chat.toggleBookmark": "Bookmark the Message",
  "talpyDen.chat.bookmarks": "Show or Hide the Chat's Bookmarks",
  "talpyDen.chat.previousBookmark": "Go to the Previous Bookmark",
  "talpyDen.chat.nextBookmark": "Go to the Next Bookmark",
  "talpyDen.chat.openWindow": "Open Its Window",
  "talpyDen.chat.keys": "Keys",
};

// In package.json's order, then the app's own
export const APP_COMMANDS: readonly AppCommand[] = [
  session("talpyDen.refresh", "Refresh", { icon: "refresh", toolbar: 3 }),
  session("talpyDen.pickHosts", "Show Claude on SSH Hosts and Containers…", { icon: "server", toolbar: 2 }),
  session("talpyDen.newChat", "New Chat…"),
  session("talpyDen.findChat", "Find a Chat…", { icon: "search", toolbar: 1 }),
  session("talpyDen.nextChat", "Go to the Chat That Needs You", { menuWhen: "talpyDen.needsYou", menu: "1_view@6" }),
  session("talpyDen.talpyChatNeedsYou", "Talpy Chat with the Chat That Needs You"),
  session("talpyDen.showRemoved", "Show Hidden Chats Again", { when: "talpyDen.hidden.chats", menuWhen: "talpyDen.hidden.chats", menu: "1_view@2" }),
  session("talpyDen.showHiddenPlans", "Show Hidden Plans Again", { when: "talpyDen.hidden.plans", menuWhen: "talpyDen.hidden.plans", menu: "1_view@3" }),
  session("talpyDen.showHiddenMemories", "Show Hidden Memories Again",
    { when: "talpyDen.hidden.memories", menuWhen: "talpyDen.hidden.memories", menu: "1_view@4" }),
  session("talpyDen.showHiddenProjects", "Show Hidden Projects Again",
    { when: "talpyDen.hidden.projects", menuWhen: "talpyDen.hidden.projects", menu: "1_view@5" }),
  app("talpyDen.setupUsageBars", "Set Up Plan Usage Bars…", "setUpUsageBars", { menu: "2_usage@1" }),
  app("talpyDen.removeUsageBars", "Remove the Plan Usage Status-Line Snippet…", "removeUsageBars"),
  app("talpyDen.openUsagePage", "Open Usage Page on claude.ai", "openUsagePage", { menu: "2_usage@2" }),
  session("talpyDen.playPeekaboo", "Play Peekaboo with Talpy", { menuWhen: PETS, menu: "1_view@7" }),
  session("talpyDen.runWithTalpy", "Run with Talpy", { menuWhen: PETS, menu: "1_view@7" }),
  session("talpyDen.digWithTalpy", "Dig with Talpy", { menuWhen: PETS, menu: "1_view@7" }),
  app("talpyDen.playfulOn", "Turn On Playful Talpy", "playfulOn", { menuWhen: "config.talpyDen.showPet && !config.talpyDen.playfulTalpy", menu: "1_view@8" }),
  app("talpyDen.playfulOff", "Turn Off Playful Talpy", "playfulOff", { menuWhen: PETS, menu: "1_view@8" }),
  app("talpyDen.openSettings", "Open Settings", "openSettings", { icon: "gear", toolbar: 4 }),
  session("talpyDen.toggleDemo", "Toggle Demo Data (for Screenshots)"),
  app("talpyDen.showLog", "Show Log", "showLog"),
  session("talpyDen.answerPermissions", "Answer Permission Prompts from Talpy Den…"),
  session("talpyDen.liveMode", "Live Mode…"),
  session("talpyDen.dictationModels", "Dictation Models…"),
  session("talpyDen.suggestHiddenReplies", "Suggest Hidden Replies Again"),
  session("talpyDen.switchAccount", "Default Claude Account…", { menu: "3_accounts@3" }),
  session("talpyDen.forgetRecapHistory", "Delete the Recap's Saved History…"),
  session("talpyDen.oldChats", "Old Chats"),
  session("talpyDen.accounts", "Claude Accounts…", { menu: "3_accounts@1" }),
  session("talpyDen.addAccount", "Add Claude Account…", { menu: "3_accounts@2" }),
  session("talpyDen.allowOldest", "Allow the Oldest Prompt"),
  session("talpyDen.denyOldest", "Deny the Oldest Prompt"),
  ...Object.entries(CHAT_TITLES).map(([id, title]): AppCommand => ({ id, title, category: "Talpy Chat", run: SESSION_COMMANDS[id] })),
  app("talpyDen.app.switchView", "Switch Dashboard and Chat Area", "switchView", { icon: "layout-sidebar-left", toolbar: 0 }),
  app("talpyDen.app.setUpAgain", "Set Up Talpy Den Again…", "setUpAgain"),
  app("talpyDen.app.showDashboard", "Show Talpy Den", "showDashboard"),
  app("talpyDen.app.quit", "Quit Talpy Den", "quit"),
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

// The dashboard's toolbar and its … menu, as VS Code's view title shows them: the buttons by their place; the menu's
// groups by name, their commands by order, then title (VS Code's compareMenuItems), each shown by its view clause (a
// group with none shown isn't drawn)
export function viewTitle(context: Record<string, unknown>, settings: HostSettings): { toolbar: AppCommand[]; menu: AppCommand[][] } {
  const shows = (c: AppCommand) => c.menuWhen === undefined || when(c.menuWhen, context, settings);
  const toolbar = APP_COMMANDS.filter((c) => c.toolbar !== undefined && shows(c)).sort((a, b) => a.toolbar! - b.toolbar!);
  const inMenu = APP_COMMANDS.filter((c) => c.menu !== undefined && shows(c));
  const groups = [...new Set(inMenu.map((c) => groupOf(c.menu!)))].sort((a, b) => a.localeCompare(b));
  const menu = groups.map((g) => inMenu.filter((c) => groupOf(c.menu!) === g)
    .sort((a, b) => orderOf(a.menu!) - orderOf(b.menu!) || a.title.localeCompare(b.title)));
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
  setSetting(key: string, value: unknown): Promise<void>;
  setUpUsageBars(remove: boolean): Running;
  setUpAgain(): Running;
  showDashboard(): Running;
  quit(): Running;
  switchView(): Running; // the host's (AppHost.switchView)
}

// Each action as VS Code's extension does it: Open Usage Page opens claude.ai's usage page in the browser; Playful
// Talpy on or off writes the setting (playfulTalpy), as VS Code's writes it to the user's settings. Each done when its
// work is, failed as it fails (a settings file that can't be written: the command's error)
export function appActions(p: ActionPorts): Record<AppAction, () => Running> {
  return {
    openSettings: () => p.openSettings(),
    showLog: () => p.showLog(),
    setUpUsageBars: () => p.setUpUsageBars(false),
    removeUsageBars: () => p.setUpUsageBars(true),
    openUsagePage: () => p.openExternal(USAGE_PAGE),
    playfulOn: () => p.setSetting("playfulTalpy", true),
    playfulOff: () => p.setSetting("playfulTalpy", false),
    setUpAgain: () => p.setUpAgain(),
    showDashboard: () => p.showDashboard(),
    quit: () => p.quit(),
    switchView: () => p.switchView(),
  };
}
