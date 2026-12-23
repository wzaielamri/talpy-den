// Claude's accounts on the Agents page (components/ClaudeCard.tsx) and Add Agent…'s Claude Code (AddAgent.tsx),
// as the Plasma widget's Accounts page (package/contents/ui/configAccounts.qml) has them, in the app's words: a line per
// account (its name, its Default tag, its plan and folder, its login), Sign In… or Sign Out…, a menu with the rest, and
// the Add an account form. What each may do now is the core's (shared/model.ts accountCan, which the core checks
// again); here are only its words, its tooltip (the widget's) and whether it's off while an act runs. The words are
// the same in the app and VS Code.

import { accountCan, accountLogin, accountMore, accountNameProblem, accountRuns, claudeCommandHint } from "../../../core/src/shared/model";
import type { AccountAct, AccountInfo, HostMessage, SettingChoice } from "../../../core/src/shared/types";
import type { Shell } from "./shell";

export type AccountsTold = Extract<HostMessage, { type: "accountsPage" }>;

// An account's line: its name; its tags; its plan and folder; under it, its login, which Claude runs on it, its chats and
// whether it's hidden (the widget's words, accountDetail's)
export interface AccountLines { title: string; tags: string[]; about: string; detail: string }
export function accountLines(a: AccountInfo, shell: Shell): AccountLines {
  return {
    title: a.label,
    tags: a.default ? ["Default"] : [],
    about: [a.plan, a.folder].filter(Boolean).join(" · "),
    detail: [accountLogin({ ...a, plan: null }, true), ...accountRuns(a, shell), ...accountMore(a)].join(" · "),
  };
}

// What the card's buttons need of the machine's list: all its accounts, whether ~/.claude links (plain claude follows
// the default), whether Make Default can point something there, whether Claude's login runs there, whether an act runs
export interface CardContext { accounts: readonly AccountInfo[]; linked: boolean; canDefault: boolean; canCheck: boolean; busy: boolean }

export interface CardButton { id: AccountAct; label: string; enabled: boolean; tip: string }

// (the widget's words where it has them; the app has no panel, and Plasma's popup is its view)
const NO_CLAUDE = "Needs the claude command, which isn't found (on PATH, in ~/.local/bin, npm's or nvm's folders, nor in VS Code's Claude Code extension).";
const HIDE_TIP = "Leaves it out of the view and the accounts a chat can move to (in VS Code, the Plasma widget and GNOME too); Talpy Den stops reading it, which " +
  "makes its checks quicker, and it shows again while one of its chats runs. Its chats, history and memories stay as they are.";

// An account's acts: Sign In… or Sign Out… on its line; Make Default, Hide or Show and Remove… in its menu;
// each on as the widget's page offers it (accountCan) and no act runs, with the widget's tooltip, or why it's off
export function cardButtons(a: AccountInfo, ctx: CardContext): CardButton[] {
  const can = accountCan(a, ctx.accounts, ctx);
  const on = (ok: boolean) => ok && !ctx.busy;
  const plain = ctx.accounts.find((o) => o.main);
  const makeDefault: CardButton = {
    id: "default", label: "Make Default", enabled: on(can.default),
    tip: !a.loggedIn ? "Sign in first: an account that isn't signed in can't be the default."
      : a.default && !(ctx.linked && !a.main) ? "It's the default account."
      : ctx.accounts.length < 2 ? "It's the only account."
      : !ctx.canDefault ? "Plain claude stays on ~/.claude, a folder, so there's no default to change here."
      : a.default ? `Points plain claude (~/.claude) at it too: it runs on ${plain?.label ?? "another account"} now.`
      : ctx.linked ? "Lists it first; plain claude (~/.claude) runs on it. Not while a chat runs through ~/.claude: it would go on on this account."
      : "Lists it first. Plain claude stays on ~/.claude, a folder.",
  };
  const login: CardButton = a.loggedIn
    ? { id: "logout", label: "Sign Out…", enabled: on(can.logout),
        tip: a.chats > 0 ? "Close its chats first: they'd lose the login." : "Claude deletes this account's login (claude auth logout)." }
    : { id: "login", label: "Sign In…", enabled: on(can.login && ctx.canCheck),
        tip: ctx.canCheck ? "Opens a terminal with Claude's own login (claude auth login): sign in in your browser with the account for this folder." : `${NO_CLAUDE}\n${claudeCommandHint()}` };
  const shown = ctx.accounts.filter((o) => !o.hidden).length;
  const hide: CardButton = a.hidden
    ? { id: "show", label: "Show", enabled: on(can.show), tip: "Lists it in the view again, with its usage and recent chats." }
    : { id: "hide", label: "Hide", enabled: on(can.hide),
        tip: a.default ? "The default account is always shown." : shown < 2 ? "The other accounts are hidden: one is always shown." : HIDE_TIP };
  const remove: CardButton = { id: "remove", label: "Remove…", enabled: on(can.remove), tip: a.notRemovable || "Signs out and moves the folder to the Trash." };
  return [makeDefault, login, hide, remove];
}

// Its claude-NAME command, a check in its menu (none: the account has no command name), its value the core's
export function cardCommand(a: AccountInfo, ctx: CardContext): { act: AccountAct; label: string; checked: boolean; enabled: boolean; tip: string } | null {
  if (!a.commandName) return null;
  return {
    act: a.command ? "noCommand" : "command", label: `${a.commandName} command`, checked: a.command, enabled: !ctx.busy,
    tip: `~/.local/bin/${a.commandName} runs Claude on this account in any terminal.`,
  };
}

// The widget's note when plain claude runs on another account than the default (~/.claude links there), else ""
export function linkedNote(told: Pick<AccountsTold, "accounts" | "linked">): string {
  const accounts = told.accounts ?? [];
  const chosen = accounts.find((a) => a.default);
  const plain = accounts.find((a) => a.main);
  if (!told.linked || !chosen || !plain || chosen.key === plain.key) return "";
  return `${chosen.label} is the default account, but plain claude runs on ${plain.label} (~/.claude links there). Make Default on ${chosen.label} points plain claude there too.`;
}

// The Add form's name, as it's typed: its problem (accountNameProblem: accounts.py's rules), or the folder it makes
export function nameLine(typed: string, accounts: readonly AccountInfo[]): { text: string; problem: boolean } {
  const name = typed.trim();
  if (!name) return { text: "Its folder will be ~/.claude-NAME", problem: false };
  const problem = accountNameProblem(name, accounts.map((a) => a.folder));
  return problem ? { text: problem, problem: true } : { text: `Folder: ~/.claude-${name}`, problem: false };
}

// Its Settings choices (the widget's): shared with each account, or Claude's defaults; the one picked, kept while it's
// one of them (else the first); and what it means
export function shareChoices(accounts: readonly AccountInfo[]): SettingChoice[] {
  return [...accounts.map((a) => ({ value: a.key, label: `Shared with ${a.label}` })), { value: "", label: "Claude's defaults, nothing shared" }];
}
export function sharePicked(picked: string | null, accounts: readonly AccountInfo[]): string {
  return picked !== null && (picked === "" || accounts.some((a) => a.key === picked)) ? picked : accounts[0]?.key ?? "";
}
export function shareNote(shareFrom: string): string {
  return shareFrom
    ? "Links settings.json (your status line, so the plan usage bars work), CLAUDE.md, keybindings and your own skills, agents, commands and rules to that " +
      "account's: a change on one is a change on both. The login, MCP servers, plugins and the skills claude.ai syncs stay per account."
    : "A fresh folder: Claude starts with its defaults. Plan usage shows once Claude fetched it (/usage), or after you give the account a status " +
      "line and run install.sh again.";
}

// Its command switch's words, and the button's note
export function addCommandLabel(typed: string, accounts: readonly AccountInfo[]): string {
  const name = typed.trim();
  return name && !nameLine(name, accounts).problem ? `Add a claude-${name} command` : "Add a claude-NAME command";
}
export const ADD_COMMAND_NOTE = "In ~/.local/bin: runs Claude on the new account in any terminal.";
export const ADD_BUTTON = "Add and Sign In…";
// (the first account: Claude's own folder; its name, once it's there)
export const FIRST_ACCOUNT = { key: ".claude", folder: "~/.claude" };
export const FIRST_NOTE = "A terminal opens with Claude's own login: sign in in your browser. Claude keeps the login in ~/.claude; Talpy Den never sees it.";
export const ADD_NOTE = "A terminal opens with Claude's own login: sign in in your browser with the other account. Claude keeps the login in the new " +
  "folder; Talpy Den never sees it.";
// Whether Add and Sign In… is on: a name with no problem, Claude's login there, no act running
export function canAdd(typed: string, ctx: CardContext): boolean {
  return !!typed.trim() && !nameLine(typed, ctx.accounts).problem && ctx.canCheck && !ctx.busy;
}
